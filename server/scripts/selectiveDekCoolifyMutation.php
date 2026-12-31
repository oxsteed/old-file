<?php
declare(strict_types=1);

// Private transaction primitive, deliberately not mounted or exposed by any
// CLI, HTTP route, worker, or automatic release. A reviewed owner driver must
// independently authenticate the exact wrapped-keyring recovery package and
// live phase, durable one-use intent, and external maintenance writer fence.
// The database locks below are NOT that authority or a runtime writer fence.
namespace OxSteed\Owner;

use App\Models\Application;
use App\Models\EnvironmentVariable;
use Illuminate\Support\Facades\DB;

final class SelectiveDekCoolifyMutation
{
    private const KEY = 'OXSTEED_DEK_KEYRING';
    private const MAX_BYTES = 1048576;
    private const REFUSAL = 'Selective DEK Coolify configuration transition refused';

    private static function requireCondition(bool $condition): void
    {
        if (!$condition) throw new \RuntimeException(self::REFUSAL);
    }

    private static function raw(object $model): array
    {
        $raw = $model->getRawOriginal();
        ksort($raw, SORT_STRING);
        return $raw;
    }

    private static function snapshot(object $app, array $rows): string
    {
        return hash('sha256', json_encode([
            'application' => self::raw($app),
            'environment' => array_map(self::raw(...), $rows),
        ], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    }

    private static function isDigest(string $digest): bool
    {
        return preg_match('/^[a-f0-9]{64}$/D', $digest) === 1;
    }

    private static function app(string $uuid): object
    {
        self::requireCondition(preg_match('/^[a-zA-Z0-9-]{8,64}$/D', $uuid) === 1);
        $app = Application::query()->where('uuid', $uuid)->lockForUpdate()->sole();
        self::requireCondition($app->build_pack === 'dockercompose');
        return $app;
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
        $prod = $preview = null;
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
        // Existing runtime-only literal row required. Preserve either actual show-once boolean. Never call a create
        // hook, change its flags, or copy anything to a preview row.
        self::requireCondition($prod !== null &&
            $prod->is_runtime === true && $prod->is_buildtime === false &&
            $prod->is_literal === true && $prod->is_multiline === false &&
            is_bool($prod->is_shown_once) && $prod->is_shared === false);
        return [$prod, $preview, $other];
    }

    private static function ringBytes(object $row): string
    {
        $value = $row->value;
        self::requireCondition(is_string($value) && strlen($value) > 0 && strlen($value) <= self::MAX_BYTES);
        return $value;
    }

    private static function rawValueDigest(object $row): string
    {
        $value = self::raw($row)['value'] ?? null;
        self::requireCondition(is_string($value) && strlen($value) > 0);
        return hash('sha256', $value);
    }

    // Only a coarse transport sanity check; all wrapped entries, purposes,
    // status changes, canonical bytes, KEK and historical ciphertext proof
    // MUST be verified by selectiveDekRotationContinuity in the owner adapter.
    private static function checkRingShape(string $value): void
    {
        self::requireCondition(strlen($value) > 0 && strlen($value) <= self::MAX_BYTES
            && !str_contains($value, "\0") && !str_contains($value, "\r") && !str_contains($value, "\n"));
        $parsed = json_decode($value, true, 32, JSON_THROW_ON_ERROR);
        self::requireCondition(is_array($parsed));
        if (!array_is_list($parsed)) {
            self::requireCondition(array_keys($parsed) === ['keys'] && is_array($parsed['keys']));
            $parsed = $parsed['keys'];
        }
        self::requireCondition(array_is_list($parsed) && count($parsed) > 0);
        foreach ($parsed as $entry) {
            self::requireCondition(is_array($entry) && count($entry) === 4);
            foreach (['keyId','purpose','status','wrapped'] as $field) {
                self::requireCondition(isset($entry[$field]) && is_string($entry[$field]) && $entry[$field] !== '');
            }
            self::requireCondition(in_array($entry['status'], ['active','retired'], true));
        }
    }

    private static function transaction(callable $fn): array
    {
        try {
            return DB::transaction(function () use ($fn): array {
                DB::statement("SET LOCAL lock_timeout = '5s'");
                DB::statement("SET LOCAL statement_timeout = '10s'");
                DB::statement('LOCK TABLE environment_variables IN SHARE ROW EXCLUSIVE MODE');
                return $fn();
            }, 1);
        } catch (\Throwable $error) {
            // Never expose model values, query bindings or underlying errors.
            throw new \RuntimeException(self::REFUSAL);
        }
    }

    // Count/digest-only snapshot, scoped to an existing exact production
    // row. The digests bind complete raw encrypted rows and separately bind
    // exact logical wrapped-keyring bytes without returning either.
    public static function inspect(string $appUuid): array
    {
        return self::transaction(function () use ($appUuid): array {
            $app = self::app($appUuid);
            $rows = self::rows($app);
            [$prod, $preview] = self::split($rows);
            $value = self::ringBytes($prod);
            self::checkRingShape($value);
            return [
                'snapshot_sha256' => self::snapshot($app, $rows),
                'production_row_id' => $prod->getKey(),
                'production_raw_value_sha256' => self::rawValueDigest($prod),
                'production_wrapped_value_sha256' => hash('sha256', $value),
                'environment_rows' => count($rows),
                'preview_present' => $preview !== null,
                'existing_runtime_only_literal' => true,
                'production_is_shown_once' => $prod->is_shown_once,
            ];
        });
    }

    // This method is a transaction-only primitive; not an authority entry.
    // The trusted, independently authenticated owner runner must pass the
    // exact package-derived bytes and the independently observed CAS tuple.
    // A failed/lost result is ambiguous to that runner: no retry or old
    // keyring restore after an active-generation write may be inferred.
    public static function replaceExisting(
        string $appUuid,
        string $expectedSnapshotSha256,
        int $expectedProductionRowId,
        string $expectedRawValueSha256,
        string $expectedWrappedValueSha256,
        string $expectedCandidateSha256,
        string $candidateRing
    ): array {
        return self::transaction(function () use ($appUuid, $expectedSnapshotSha256, $expectedProductionRowId,
            $expectedRawValueSha256, $expectedWrappedValueSha256, $expectedCandidateSha256, $candidateRing): array {
            foreach ([$expectedSnapshotSha256, $expectedRawValueSha256, $expectedWrappedValueSha256, $expectedCandidateSha256] as $d)
                self::requireCondition(self::isDigest($d));
            self::checkRingShape($candidateRing);
            self::requireCondition($expectedProductionRowId > 0
                && !hash_equals($expectedWrappedValueSha256, $expectedCandidateSha256)
                && hash_equals($expectedCandidateSha256, hash('sha256', $candidateRing)));
            $app = self::app($appUuid);
            $beforeApp = self::raw($app);
            $rows = self::rows($app);
            self::requireCondition(hash_equals($expectedSnapshotSha256, self::snapshot($app, $rows)));
            [$prod, $preview, $other] = self::split($rows);
            $prodBefore = self::raw($prod);
            $previewBefore = $preview === null ? null : self::raw($preview);
            self::requireCondition($prod->getKey() === $expectedProductionRowId
                && hash_equals($expectedRawValueSha256, self::rawValueDigest($prod))
                && hash_equals($expectedWrappedValueSha256, hash('sha256', self::ringBytes($prod))));

            // Only existing row value changes. Model hooks remain in effect.
            $prod->fill(['value' => $candidateRing]);
            self::requireCondition($prod->save());

            $app = self::app($appUuid);
            $afterRows = self::rows($app);
            [$stored, $storedPreview, $afterOther] = self::split($afterRows);
            self::requireCondition($stored->getKey() === $expectedProductionRowId
                && $stored->is_shown_once === $prod->is_shown_once
                && hash_equals($candidateRing, self::ringBytes($stored))
                && !hash_equals($expectedRawValueSha256, self::rawValueDigest($stored))
                && count($afterRows) === count($rows)
                && $afterOther === $other
                && ($storedPreview === null ? null : self::raw($storedPreview)) === $previewBefore);
            $storedRaw = self::raw($stored);
            // All attributes and existing runtime flags preserved except
            // encrypted value and normal update timestamp.
            unset($prodBefore['value'], $prodBefore['updated_at'], $storedRaw['value'], $storedRaw['updated_at']);
            self::requireCondition($prodBefore === $storedRaw);
            $afterApp = self::raw($app);
            // Audited Coolify model may invalidate its generated compose
            // cache. No actual application setting may be altered.
            self::requireCondition(($afterApp['docker_compose'] ?? null) === null
                || ($afterApp['docker_compose'] ?? null) === ($beforeApp['docker_compose'] ?? null));
            unset($beforeApp['docker_compose'], $beforeApp['updated_at'], $afterApp['docker_compose'], $afterApp['updated_at']);
            self::requireCondition($beforeApp === $afterApp);

            return [
                'snapshot_sha256' => self::snapshot($app, $afterRows),
                'production_row_id' => $stored->getKey(),
                'production_raw_value_sha256' => self::rawValueDigest($stored),
                'production_wrapped_value_sha256' => hash('sha256', self::ringBytes($stored)),
                'environment_rows' => count($afterRows),
                'preview_present' => $storedPreview !== null,
                'existing_runtime_only_literal' => true,
                'production_is_shown_once' => $stored->is_shown_once,
                'production_keyring_verified' => true,
                'preview_rows_unchanged' => true,
                'unrelated_environment_rows_unchanged' => true,
                'runtime_restart_verified' => false,
                'external_writer_fence_verified' => false,
                'owner_authority_verified' => false,
            ];
        });
    }
}
