<?php
declare(strict_types=1);

// Owner-only transaction primitive for the Coolify Laravel runtime.
// No CLI entrypoint, HTTP route, or automatic invocation. The caller must
// authenticate the recovery package and current release, acquire the external
// writer/deployment fence, obtain a fresh empty index census and exact owner
// approval BEFORE calling. A database row lock is not that external fence.
namespace OxSteed\Owner;

use App\Models\Application;
use App\Models\EnvironmentVariable;
use Illuminate\Support\Facades\DB;

final class InitialBlindIndexCoolifyMutation
{
    private const KEY = 'OXSTEED_BLIND_INDEX_KEY';

    private static function requireCondition(bool $ok): void
    {
        if (!$ok) {
            throw new \RuntimeException('Initial blind-index configuration transition refused');
        }
    }

    private static function encoded(array $value): string
    {
        return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    private static function raw(object $model): array
    {
        $row = $model->getRawOriginal();
        ksort($row, SORT_STRING);
        return $row;
    }

    // Complete raw encrypted Coolify rows, not plaintext values or partial
    // metadata. Include only digests/counts in the operator receipt.
    private static function snapshot(object $app, array $rows): string
    {
        return hash('sha256', self::encoded([
            'application' => self::raw($app),
            'environment' => array_map(self::raw(...), $rows),
        ]));
    }

    private static function rows(object $app): array
    {
        return EnvironmentVariable::query()
            ->where('resourceable_type', $app->getMorphClass())
            ->where('resourceable_id', $app->getKey())
            ->orderBy('id')->lockForUpdate()->get()->all();
    }

    private static function split(array $rows): array
    {
        $prod = null;
        $preview = null;
        $other = [];
        foreach ($rows as $row) {
            if ($row->key !== self::KEY) {
                $other[] = self::raw($row);
                continue;
            }
            if ($row->is_preview === true) {
                self::requireCondition($preview === null);
                $preview = $row;
            } else {
                self::requireCondition($row->is_preview === false && $prod === null);
                $prod = $row;
            }
        }
        return [$prod, $preview, $other];
    }

    private static function blank(?object $row): bool
    {
        return $row === null || $row->value === null || $row->value === '';
    }

    private static function app(string $uuid): object
    {
        self::requireCondition(preg_match('/^[a-zA-Z0-9-]{8,64}$/D', $uuid) === 1);
        $app = Application::query()->where('uuid', $uuid)->lockForUpdate()->sole();
        self::requireCondition($app->build_pack === 'dockercompose');
        return $app;
    }

    // A table lock also fences concurrent new environment-variable rows;
    // locking existing rows alone cannot catch insertion of an absent key.
    private static function transaction(callable $operation): array
    {
        try {
            return DB::transaction(function () use ($operation): array {
                DB::statement("SET LOCAL lock_timeout = '5s'");
                DB::statement("SET LOCAL statement_timeout = '10s'");
                DB::statement('LOCK TABLE environment_variables IN SHARE ROW EXCLUSIVE MODE');
                return $operation();
            }, 1);
        } catch (\Throwable $e) {
            // Do not include query bindings, values, or previous exceptions.
            throw new \RuntimeException('Initial blind-index configuration transition refused');
        }
    }

    // Call only as part of the separately authorized count-only preflight.
    // No raw variable values, raw rows, preview keys or app data are returned.
    public static function inspect(string $appUuid): array
    {
        return self::transaction(function () use ($appUuid): array {
            $app = self::app($appUuid);
            $rows = self::rows($app);
            [$prod, $preview] = self::split($rows);
            self::requireCondition(self::blank($prod));
            return [
                'snapshot_sha256' => self::snapshot($app, $rows),
                'environment_rows' => count($rows),
                'production_present' => $prod !== null,
                'production_blank' => true,
                'preview_present' => $preview !== null,
                'preview_blank' => self::blank($preview),
            ];
        });
    }

    // Key arrives in private process memory from the verified encrypted
    // package, never as a CLI argument or environment variable. This method
    // does not grant authority or restart any service.
    public static function install(string $appUuid, string $expectedSnapshotSha256, string $candidateRoot): array
    {
        self::requireCondition(preg_match('/^[a-f0-9]{64}$/D', $expectedSnapshotSha256) === 1);
        self::requireCondition(preg_match('/^[a-f0-9]{64}$/D', $candidateRoot) === 1
            && !preg_match('/^0+$/D', $candidateRoot));
        return self::transaction(function () use ($appUuid, $expectedSnapshotSha256, $candidateRoot): array {
            $app = self::app($appUuid);
            $beforeApp = self::raw($app);
            $rows = self::rows($app);
            self::requireCondition(hash_equals($expectedSnapshotSha256, self::snapshot($app, $rows)));
            [$prod, $preview, $other] = self::split($rows);
            self::requireCondition(self::blank($prod));
            $previewBefore = $preview === null ? null : self::raw($preview);
            self::requireCondition($preview === null || !is_string($preview->value) || !hash_equals($preview->value, $candidateRoot));
            $createdProduction = $prod === null;
            $prodBefore = $prod === null ? null : self::raw($prod);
            if ($prod === null) {
                // Coolify's created hook auto-copies production values into
                // preview. NEVER create the actual secret. Create BLANK only,
                // then update the existing production row in this transaction.
                $prod = new EnvironmentVariable([
                    'key' => self::KEY, 'value' => '', 'is_preview' => false,
                    'resourceable_type' => $app->getMorphClass(),
                    'resourceable_id' => $app->getKey(), 'is_runtime' => true,
                    'is_buildtime' => false, 'is_literal' => true,
                    'is_multiline' => false, 'is_shown_once' => true,
                    'is_shared' => false, 'is_required' => false,
                ]);
                self::requireCondition($prod->save());
                $prodBefore = self::raw($prod->fresh());
            }
            $prod->fill([
                'value' => $candidateRoot, 'is_runtime' => true,
                'is_buildtime' => false, 'is_literal' => true,
                'is_multiline' => false, 'is_shown_once' => true,
                'is_shared' => false,
            ]);
            self::requireCondition($prod->save());

            // Verify readback and the full untouched scope before commit.
            $app = self::app($appUuid);
            $afterRows = self::rows($app);
            [$stored, $storedPreview, $afterOther] = self::split($afterRows);
            self::requireCondition($stored !== null && hash_equals($candidateRoot, (string)$stored->value)
                && $stored->is_runtime === true && $stored->is_buildtime === false
                && $stored->is_literal === true && $stored->is_multiline === false
                && $stored->is_shown_once === true && $stored->is_shared === false
                && $other === $afterOther);
            // A preexisting preview is byte-for-byte unchanged. An absent
            // preview may be created only by the normal BLANK create hook.
            if ($previewBefore !== null) {
                self::requireCondition($storedPreview !== null && self::raw($storedPreview) === $previewBefore);
            } elseif ($createdProduction) {
                self::requireCondition($storedPreview !== null && self::blank($storedPreview)
                    && $storedPreview->is_runtime === true && $storedPreview->is_buildtime === false
                    && $storedPreview->is_shown_once === true);
            } else {
                self::requireCondition($storedPreview === null);
            }
            self::requireCondition(count($afterRows) === count($rows)
                + ($createdProduction ? 1 : 0) + ($createdProduction && $previewBefore === null ? 1 : 0));
            self::requireCondition($storedPreview === null || !is_string($storedPreview->value)
                || !hash_equals($storedPreview->value, $candidateRoot));
            $storedRaw = self::raw($stored);
            foreach (['value','is_runtime','is_buildtime','is_literal','is_multiline','is_shown_once',
                'is_shared','preserve_compose_null','updated_at'] as $field) {
                unset($prodBefore[$field], $storedRaw[$field]);
            }
            self::requireCondition($prodBefore === $storedRaw);
            // Coolify invalidates generated compose on locking/updating a
            // value. Permit only that cache invalidation and its timestamp.
            $afterApp = self::raw($app);
            self::requireCondition(($afterApp['docker_compose'] ?? null) === null
                || ($afterApp['docker_compose'] ?? null) === ($beforeApp['docker_compose'] ?? null));
            unset($beforeApp['docker_compose'], $beforeApp['updated_at'],
                $afterApp['docker_compose'], $afterApp['updated_at']);
            self::requireCondition($beforeApp === $afterApp);
            return [
                'snapshot_sha256' => self::snapshot($app, $afterRows),
                'production_key_verified' => true,
                'preview_secret_not_copied' => true,
                'unrelated_environment_rows_unchanged' => true,
                'runtime_restart_verified' => false,
                'external_writer_fence_verified' => false,
            ];
        });
    }
}
