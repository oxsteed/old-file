<?php
declare(strict_types=1);

// Synthetic contract rehearsal; no Laravel boot, database connection,
// provider credentials, real data or production runtime. Model stub mirrors
// the installed Coolify create-preview and updated-cache hooks.
namespace Fixture {
    final class State {
        public static array $app = [];
        public static array $rows = [];
        public static array $statements = [];
        public static array $createdValues = [];
        public static bool $corruptOther = false;
        public static bool $copyOnUpdate = false;
        public static function reset(array $rows): void {
            self::$app = ['id'=>15,'uuid'=>'test-app-uuid','build_pack'=>'dockercompose','docker_compose'=>'synthetic cache','updated_at'=>'before'];
            self::$rows = $rows;
            self::$statements = [];
            self::$createdValues = [];
            self::$corruptOther = self::$copyOnUpdate = false;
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
        public function getRawOriginal(): array { return $this->row; }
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
            return true;
        }
    }
}
namespace {
    use Fixture\State;
    use OxSteed\Owner\InitialBlindIndexCoolifyMutation as Mutation;
    require __DIR__.'/initialBlindIndexCoolifyMutation.php';
    const KEY_NAME='OXSTEED_BLIND_INDEX_KEY';
    function check(bool $ok): void { if (!$ok) throw new RuntimeException('synthetic assertion failed'); }
    function row(int $id,string $key,?string $value,bool $preview=false): array {
        return ['id'=>$id,'key'=>$key,'value'=>$value,'resourceable_type'=>\App\Models\Application::class,
            'resourceable_id'=>15,'is_preview'=>$preview,'is_literal'=>true,'is_runtime'=>true,
            'is_buildtime'=>false,'is_shared'=>false,'is_multiline'=>false,'is_shown_once'=>true,
            'is_required'=>false,'updated_at'=>'before'];
    }
    function refused(callable $fn):void {
        $before=[State::$app,State::$rows];
        try { $fn(); } catch (RuntimeException $e) {
            check($e->getMessage()==='Initial blind-index configuration transition refused');
            check([State::$app,State::$rows]===$before);
            return;
        }
        throw new RuntimeException('expected refusal');
    }
    $root=str_repeat('a',64);
    $other=row(1,'UNRELATED','synthetic-other');
    $cases=[
        [1=>$other],
        [1=>$other,2=>row(2,KEY_NAME,'')],
        [1=>$other,2=>row(2,KEY_NAME,null),3=>row(3,KEY_NAME,'synthetic-preview',true)],
        [1=>$other,3=>row(3,KEY_NAME,'synthetic-preview',true)],
    ];
    foreach ($cases as $case) {
        State::reset($case);
        $pre=Mutation::inspect('test-app-uuid');
        check($pre['production_blank'] && !str_contains(json_encode($pre),'synthetic-other'));
        check(in_array('LOCK TABLE environment_variables IN SHARE ROW EXCLUSIVE MODE',State::$statements,true));
        $result=Mutation::install('test-app-uuid',$pre['snapshot_sha256'],$root);
        check($result['production_key_verified'] && $result['preview_secret_not_copied']
            && $result['unrelated_environment_rows_unchanged'] && !$result['runtime_restart_verified']);
        check(!str_contains(json_encode($result),$root));
        check(State::$rows[1]===$other);
        foreach (State::$createdValues as $value) check($value==='');
        foreach (State::$rows as $r) if ($r['key']===KEY_NAME && $r['is_preview']) check($r['value']!==$root);
        refused(fn()=>Mutation::install('test-app-uuid',$pre['snapshot_sha256'],$root));
    }
    State::reset([1=>$other,2=>row(2,KEY_NAME,'already-present')]);
    refused(fn()=>Mutation::inspect('test-app-uuid'));
    State::reset([1=>$other,2=>row(2,KEY_NAME,''),3=>row(3,KEY_NAME,'')]);
    refused(fn()=>Mutation::inspect('test-app-uuid'));
    State::reset([1=>$other,2=>row(2,KEY_NAME,$root,true)]);
    $p=Mutation::inspect('test-app-uuid');
    refused(fn()=>Mutation::install('test-app-uuid',$p['snapshot_sha256'],$root));
    State::reset([1=>$other]);
    $p=Mutation::inspect('test-app-uuid');
    State::$rows[1]['value']='concurrent unrelated change';
    refused(fn()=>Mutation::install('test-app-uuid',$p['snapshot_sha256'],$root));
    State::reset([1=>$other]); $p=Mutation::inspect('test-app-uuid');
    State::$corruptOther=true;
    refused(fn()=>Mutation::install('test-app-uuid',$p['snapshot_sha256'],$root));
    State::reset([1=>$other]); $p=Mutation::inspect('test-app-uuid');
    State::$copyOnUpdate=true;
    refused(fn()=>Mutation::install('test-app-uuid',$p['snapshot_sha256'],$root));
    echo "PASS exact Coolify mutation contract: blank-create, update-only, preview containment, stale/duplicate/changed scope and rollback; synthetic model only\n";
}
