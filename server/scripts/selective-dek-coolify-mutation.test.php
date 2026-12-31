<?php
declare(strict_types=1);

// Synthetic contract rehearsal; no Laravel boot, database connection,
// provider credentials, real data or production runtime. Model stub mirrors
// the installed Coolify create-preview and updated-cache hooks. Raw encrypted value fingerprint is modeled separately.
namespace Fixture {
    final class State {
        public static array $app = [];
        public static array $rows = [];
        public static array $statements = [];
        public static array $createdValues = [];
        public static bool $corruptOther = false;
        public static bool $copyOnUpdate = false;
        public static bool $corruptFlag = false;
        public static bool $corruptApp = false;
        public static function reset(array $rows): void {
            self::$app = ['id'=>15,'uuid'=>'test-app-uuid','build_pack'=>'dockercompose','docker_compose'=>'synthetic cache','updated_at'=>'before'];
            self::$rows = $rows;
            self::$statements = [];
            self::$createdValues = [];
            self::$corruptOther = self::$copyOnUpdate = self::$corruptFlag = self::$corruptApp = false;
        }
    }
    class Query {
        private array $filters = [];
        public function __construct(private string $class) {}
        public function where(string $field, mixed $value): self { $this->filters[$field]=$value; return $this; }
        public function orderBy(string $field): self { return $this; }
        public function lockForUpdate(): self { return $this; }
        public function get(): self { return $this; }
        public function all(): array {
            $items = $this->class === \App\Models\Application::class ? [State::$app] : State::$rows;
            $out = [];
            foreach ($items as $row) {
                foreach ($this->filters as $key=>$value) {
                    if (($row[$key]??null)!==$value) continue 2;
                }
                $out[]=new $this->class($row);
            }
            usort($out,fn($a,$b)=>$a->id<=>$b->id);
            return $out;
        }
        public function sole(): object {
            $rows=$this->all();
            if (count($rows)!==1) throw new \RuntimeException('fixture not sole');
            return $rows[0];
        }
    }
    class Model {
        public function __construct(protected array $row) {}
        public function __get(string $name): mixed { return $this->row[$name]??null; }
        public function getRawOriginal(): array {
            $row=$this->row;
            if ($this instanceof \App\Models\EnvironmentVariable && is_string($row['value']??null))
                $row['value']='synthetic-encrypted-'.hash('sha256',$row['value']);
            return $row;
        }
        public static function query(): Query { return new Query(static::class); }
        public function getKey(): mixed { return $this->row['id']; }
        public function getMorphClass(): string { return static::class; }
    }
}
namespace Illuminate\Support\Facades {
    use Fixture\State;
    final class DB {
        public static function transaction(callable $fn,int $attempts): mixed {
            $app=State::$app;$rows=State::$rows;
            try { return $fn(); } catch (\Throwable $e) { State::$app=$app;State::$rows=$rows;throw $e; }
        }
        public static function statement(string $sql): bool { State::$statements[]=$sql;return true; }
    }
}
namespace App\Models {
    use Fixture\{Model,State};
    final class Application extends Model {}
    final class EnvironmentVariable extends Model {
        public function fill(array $fields): self { $this->row=array_replace($this->row,$fields);return $this; }
        public function fresh(): self { return new self(State::$rows[$this->id]); }
        public function save(): bool {
            $created=!isset($this->row['id']);
            if ($created) {
                $this->row['id']=max([0,...array_keys(State::$rows)])+1;
                $this->row['updated_at']='create';
                State::$createdValues[]=$this->value;
            } else {
                $this->row['updated_at']='after';
            }
            State::$rows[$this->id]=$this->row;
            if ($created && !$this->is_preview) {
                $hasPreview=false;
                foreach (State::$rows as $row) {
                    if ($row['key']===$this->key && $row['is_preview']) $hasPreview=true;
                }
                if (!$hasPreview) {
                    $copy=$this->row;
                    unset($copy['id']);
                    $copy['is_preview']=true;
                    (new self($copy))->save();
                }
            }
            if (!$created && $this->is_shown_once) State::$app['docker_compose']=null;
            if (!$created && State::$copyOnUpdate) {
                foreach (State::$rows as &$row) if ($row['key']===$this->key && $row['is_preview']) $row['value']=$this->value;
                unset($row);
            }
            if (!$created && State::$corruptOther) State::$rows[1]['value']='unexpected';
            if (!$created && State::$corruptFlag) State::$rows[$this->id]['is_required']=true;
            if (!$created && State::$corruptApp) State::$app['build_pack']='changed';
            return true;
        }
    }
}
namespace {
    use Fixture\State;
    use OxSteed\Owner\SelectiveDekCoolifyMutation as Mutation;
    require __DIR__.'/selectiveDekCoolifyMutation.php';
    const KEY_NAME='OXSTEED_DEK_KEYRING';
    function check(bool $ok): void { if (!$ok) throw new RuntimeException('synthetic assertion failed'); }
    function row(int $id,string $key,?string $value,bool $preview=false): array {
        return ['id'=>$id,'key'=>$key,'value'=>$value,'resourceable_type'=>\App\Models\Application::class,
            'resourceable_id'=>15,'is_preview'=>$preview,'is_literal'=>true,'is_runtime'=>true,
            'is_buildtime'=>false,'is_shared'=>false,'is_multiline'=>false,'is_shown_once'=>true,
            'is_required'=>false,'updated_at'=>'before'];
    }
    function refused(callable $fn):void {
        $before=[State::$app,State::$rows,State::$createdValues];
        try { $fn(); } catch (RuntimeException $e) {
            check($e->getMessage()==='Selective DEK Coolify configuration transition refused');
            check([State::$app,State::$rows,State::$createdValues]===$before);
            return;
        }
        throw new RuntimeException('expected refusal');
    }
    function replace(array $pre,string $candidate,array $override=[]):array {
        $args=array_replace([
            'snapshot'=>$pre['snapshot_sha256'],'id'=>$pre['production_row_id'],
            'raw'=>$pre['production_raw_value_sha256'],'old'=>$pre['production_wrapped_value_sha256'],
            'candidate'=>hash('sha256',$candidate),
        ],$override);
        return Mutation::replaceExisting('test-app-uuid',$args['snapshot'],$args['id'],$args['raw'],
            $args['old'],$args['candidate'],$candidate);
    }
    function ring(array $entries):string {return json_encode(['keys'=>$entries],JSON_THROW_ON_ERROR);}
    $oldEntry=['keyId'=>'messaging-bootstrap','purpose'=>'messaging','status'=>'active','wrapped'=>'synthetic-old'];
    $newEntry=['keyId'=>'messaging-fixture','purpose'=>'messaging','status'=>'retired','wrapped'=>'synthetic-new'];
    $original=ring([$oldEntry]);
    $compat=ring([$oldEntry,$newEntry]);
    $active=ring([array_replace($oldEntry,['status'=>'retired']),array_replace($newEntry,['status'=>'active'])]);
    $other=row(1,'UNRELATED','synthetic-unrelated');
    $prod=row(2,KEY_NAME,$original);
    $preview=row(3,KEY_NAME,'synthetic-preview',true);
    foreach ([[false,false],[false,true],[true,false],[true,true]] as [$withPreview,$shownOnce]) {
        State::reset([1=>$other,2=>array_replace($prod,['is_shown_once'=>$shownOnce])]+($withPreview?[3=>$preview]:[]));
        $pre=Mutation::inspect('test-app-uuid');
        check($pre['existing_runtime_only_literal']&&$pre['production_row_id']===2);
        check($pre['preview_present']===$withPreview && $pre['production_is_shown_once']===$shownOnce);
        check($pre['production_wrapped_value_sha256']===hash('sha256',$original));
        check($pre['production_raw_value_sha256']!==$pre['production_wrapped_value_sha256']);
        check(in_array('LOCK TABLE environment_variables IN SHARE ROW EXCLUSIVE MODE',State::$statements,true));
        // Compatibility -> active -> compatibility rollback, same row only.
        foreach ([$compat,$active,$compat] as $candidate) {
            $result=replace($pre,$candidate);
            check($result['production_keyring_verified'] && $result['preview_rows_unchanged']
                && $result['unrelated_environment_rows_unchanged'] && !$result['runtime_restart_verified']
                && !$result['external_writer_fence_verified'] && !$result['owner_authority_verified']);
            check($result['production_wrapped_value_sha256']===hash('sha256',$candidate));
            check($result['production_raw_value_sha256']!==$pre['production_raw_value_sha256'] && $result['production_is_shown_once']===$shownOnce && State::$rows[2]['is_shown_once']===$shownOnce);
            check(State::$rows[1]===$other && (State::$rows[3]??null)===($withPreview?$preview:null));
            check(count(State::$rows)===($withPreview?3:2) && State::$createdValues===[]);
            check(!str_contains(json_encode($result),'synthetic-'));
            refused(fn()=>replace($pre,$candidate));
            $pre=Mutation::inspect('test-app-uuid');
        }
    }
    // Never insert a missing key, adopt a blank row, change flags, or accept
    // malformed JSON/digest or duplicate production/preview rows.
    foreach ([[1=>$other], [1=>$other,2=>row(2,KEY_NAME,'')],
      [1=>$other,2=>row(2,KEY_NAME,null)], [1=>$other,2=>$prod,3=>row(3,KEY_NAME,$original)],
      [1=>$other,2=>$prod,3=>$preview,4=>row(4,KEY_NAME,'duplicate',true)],
      [1=>$other,2=>array_replace($prod,['is_buildtime'=>true])],
      [1=>$other,2=>array_replace($prod,['is_shown_once'=>null])]] as $rows) {
        State::reset($rows); refused(fn()=>Mutation::inspect('test-app-uuid'));
    }
    State::reset([1=>$other,2=>$prod,3=>$preview]); $pre=Mutation::inspect('test-app-uuid');
    foreach (['snapshot','raw','old','candidate'] as $digest) refused(fn()=>replace($pre,$compat,[$digest=>str_repeat('0',64)]));
    refused(fn()=>replace($pre,$compat,['id'=>3]));
    refused(fn()=>replace($pre,$original));
    refused(fn()=>replace($pre,'invalid JSON'));
    State::$rows[1]['value']='changed'; refused(fn()=>replace($pre,$compat));
    State::reset([1=>$other,2=>$prod,3=>$preview]); $pre=Mutation::inspect('test-app-uuid');
    State::$rows[3]['value']='changed'; refused(fn()=>replace($pre,$compat));
    foreach (['corruptOther','copyOnUpdate','corruptFlag','corruptApp'] as $fault) {
        State::reset([1=>$other,2=>$prod,3=>$preview]); $pre=Mutation::inspect('test-app-uuid');
        State::${$fault}=true; refused(fn()=>replace($pre,$compat));
    }
    echo "PASS exact existing KEYRING synthetic model transaction: old/raw/snapshot CAS, three phases, no create/preview/flag effects, all rollback faults\n";
}
