<?php
declare(strict_types=1);
// Synthetic fixture ONLY. Native models are from exact cached image; no live
// application configuration, database, volumes, key, provider, host network.
ini_set('display_errors','0');
ini_set('log_errors','0');
ob_start();
try {
    $models=[
      '/var/www/html/app/Models/EnvironmentVariable.php'=>'cd195d2102d6279a01e35caff335d2b06c122e1dd69bf69fb9610344a3b57102',
      '/var/www/html/app/Models/Application.php'=>'d073d29146f37fd6eb7a995685fd0dcc9b1673d35801a473676c184c14bc3c8b',
      '/var/www/html/app/Traits/Auditable.php'=>'86c4a855e7add9a909a1269d2d7f393e1212c69e00a3fc74b9908496fbc7ec97',
      '/fixture/selectiveDekCoolifyMutation.php'=>'aaf1bf9412184177a328a7d650ee883b26957b41440703fb57cae29caf5dbfcb',
    ];
    foreach($models as $file=>$hash) if(!hash_equals($hash,hash_file('sha256',$file))) throw new RuntimeException('source mismatch');
    require '/var/www/html/vendor/autoload.php';
    $app=require '/var/www/html/bootstrap/app.php';
    $app->make(\Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $cfg=app('config');
    $cfg->set('database.default','pgsql');
    $cfg->set('database.connections.pgsql',[
        'driver'=>'pgsql','host'=>'127.0.0.1','port'=>5432,'database'=>'coolify_fixture','username'=>'fixture',
        'password'=>'synthetic-fixture-only','charset'=>'utf8','prefix'=>'','search_path'=>'public','sslmode'=>'disable'
    ]);
    $cfg->set('app.key','base64:'.base64_encode(random_bytes(32)));
    $cfg->set('app.cipher','AES-256-CBC');
    \Illuminate\Support\Facades\DB::purge('pgsql');
    $app->forgetInstance('encrypter');
    \Illuminate\Support\Facades\Facade::clearResolvedInstance('encrypter');
    \Illuminate\Support\Facades\DB::disableQueryLog();
    $identity=\Illuminate\Support\Facades\DB::selectOne("select current_database() db,current_user usr,host(inet_server_addr()) addr,current_setting('server_version_num')::int ver");
    if($identity->db!=='coolify_fixture'||$identity->usr!=='fixture'||$identity->addr!=='127.0.0.1'||$identity->ver<150000||$identity->ver>=160000)throw new RuntimeException('fixture identity refused');
    require '/fixture/selectiveDekCoolifyMutation.php';
    $m=\OxSteed\Owner\SelectiveDekCoolifyMutation::class;
    $DB=\Illuminate\Support\Facades\DB::class;
    $EV=\App\Models\EnvironmentVariable::class;
    function f(bool $ok):void{if(!$ok)throw new RuntimeException('synthetic assertion');}
    function varRow(string $k,string $v,bool $preview=false,bool $shownOnce=true):object{
        return \App\Models\EnvironmentVariable::create([
            'key'=>$k,'value'=>$v,'resourceable_type'=>\App\Models\Application::class,
            'resourceable_id'=>15,'is_preview'=>$preview,'is_literal'=>true,'is_runtime'=>true,'is_buildtime'=>false,
            'is_multiline'=>false,'is_shown_once'=>$shownOnce,'is_shared'=>false
        ]);
    }
    function rowState():array{
        $rows=\Illuminate\Support\Facades\DB::table('environment_variables')->orderBy('id')->get()->all();
        return array_map(fn($r)=>(array)$r,$rows);
    }
    function appState():array{
        return (array)\Illuminate\Support\Facades\DB::table('applications')->where('id',15)->first();
    }
    function refuse(callable $fn):void{
        $before=[rowState(), appState()];
        try{$fn();}catch(RuntimeException $e){
            f($e->getMessage()==='Selective DEK Coolify configuration transition refused');
            f($before===[rowState(),appState()]);return;
        }
        throw new RuntimeException('expected refusal');
    }
    function cas(array $pre,string $new,array $patch=[]):array{
        $a=array_replace(['snapshot'=>$pre['snapshot_sha256'],'id'=>$pre['production_row_id'],
          'raw'=>$pre['production_raw_value_sha256'],'old'=>$pre['production_wrapped_value_sha256'],'candidate'=>hash('sha256',$new)],$patch);
        return \OxSteed\Owner\SelectiveDekCoolifyMutation::replaceExisting('synthetic-app-15',$a['snapshot'],$a['id'],$a['raw'],$a['old'],$a['candidate'],$new);
    }
    function resetRows():void{
        \Illuminate\Support\Facades\DB::table('environment_variables')->delete();
        \Illuminate\Support\Facades\DB::table('applications')->where('id',15)->update(['docker_compose'=>'synthetic cached compose']);
    }
    function ring(array $entries):string{return json_encode(['keys'=>$entries],JSON_THROW_ON_ERROR);}
    $old=['keyId'=>'messaging-bootstrap','purpose'=>'messaging','status'=>'active','wrapped'=>bin2hex(random_bytes(48))];
    $next=['keyId'=>'messaging-fixture','purpose'=>'messaging','status'=>'retired','wrapped'=>bin2hex(random_bytes(48))];
    $original=ring([$old]);$compat=ring([$old,$next]);
    $active=ring([array_replace($old,['status'=>'retired']),array_replace($next,['status'=>'active'])]);
    $mutations=0;$refusals=0;$cache=['shownOnceTrue'=>0,'shownOnceFalse'=>0];
    foreach([[true,true],[true,false],[false,true],[false,false]] as [$previewPresent,$shownOnce]){
        resetRows();
        $preview=varRow('OXSTEED_DEK_KEYRING','synthetic-preview-ciphertext',true);
        $prod=varRow('OXSTEED_DEK_KEYRING',$original,false,$shownOnce);
        $other=varRow('UNRELATED','synthetic-unrelated',false);
        if(!$previewPresent)$DB::table('environment_variables')->where('id',$preview->id)->delete();
        $prod=$prod->fresh();$id=$prod->id;
        f($prod->value===$original&&$prod->getRawOriginal('value')!==$original);
        $pre=$m::inspect('synthetic-app-15');
        f($pre['preview_present']===$previewPresent&&$pre['production_row_id']===$id&&$pre['production_is_shown_once']===$shownOnce);
        f($pre['production_raw_value_sha256']===hash('sha256',$prod->getRawOriginal('value')));
        f($pre['production_wrapped_value_sha256']===hash('sha256',$original));
        foreach([$compat,$active,$compat] as $new){
            $DB::table('applications')->where('id',15)->update(['docker_compose'=>'synthetic cached compose']);
            $pre=$m::inspect('synthetic-app-15');
            $oldRows=rowState();
            $oldApp=appState();
            $r=cas($pre,$new);
            $after=$prod->fresh();
            f($after->id===$id&&$after->value===$new&&$after->getRawOriginal('value')!==$new);
            f($r['production_raw_value_sha256']===hash('sha256',$after->getRawOriginal('value')));
            f($r['production_raw_value_sha256']!==$pre['production_raw_value_sha256']);
            f($r['production_wrapped_value_sha256']===hash('sha256',$new)&&$r['production_row_id']===$id&&$r['production_is_shown_once']===$shownOnce&&$after->is_shown_once===$shownOnce);
            f(!$r['runtime_restart_verified']&&!$r['external_writer_fence_verified']&&!$r['owner_authority_verified']);
            $newRows=rowState();f(count($oldRows)===count($newRows));
            foreach($oldRows as $i=>$raw){
                $actual=$newRows[$i];f($actual['id']===$raw['id']);
                if($raw['id']===$id){unset($raw['value'],$raw['updated_at'],$actual['value'],$actual['updated_at']);}
                f($raw===$actual);
            }
            $newApp=appState();f($newApp['docker_compose']===null||$newApp['docker_compose']===$oldApp['docker_compose']);
            if($newApp['docker_compose']===null)$cache[$shownOnce?'shownOnceTrue':'shownOnceFalse']++;
            unset($oldApp['docker_compose'],$oldApp['updated_at'],$newApp['docker_compose'],$newApp['updated_at']);f($oldApp===$newApp);
            $mutations++;
            refuse(fn()=>cas($pre,$new));$refusals++;
        }
        $pre=$m::inspect('synthetic-app-15');
        foreach(['snapshot','raw','old','candidate'] as $field){refuse(fn()=>cas($pre,$active,[$field=>str_repeat('0',64)]));$refusals++;}
        refuse(fn()=>cas($pre,$active,['id'=>$other->id]));$refusals++;
        refuse(fn()=>cas($pre,'not valid JSON'));$refusals++;
        refuse(fn()=>cas($pre,$compat));$refusals++;
        $DB::table('environment_variables')->where('id',$other->id)->update(['comment'=>'changed']);
        refuse(fn()=>cas($pre,$active));$refusals++;
        $pre=$m::inspect('synthetic-app-15');
        // Actual PostgreSQL trigger injects an unexpected unrelated mutation
        // during save. Native transaction MUST roll back both changes.
        $DB::unprepared("CREATE OR REPLACE FUNCTION synthetic_bad_hook() RETURNS trigger LANGUAGE plpgsql AS \$body\$ BEGIN IF NEW.key = 'OXSTEED_DEK_KEYRING' AND NOT NEW.is_preview THEN UPDATE environment_variables SET comment='unexpected-hook-effect' WHERE key='UNRELATED'; END IF; RETURN NEW; END; \$body\$");
        $DB::unprepared('CREATE TRIGGER synthetic_bad_hook AFTER UPDATE OF value ON environment_variables FOR EACH ROW EXECUTE FUNCTION synthetic_bad_hook()');
        refuse(fn()=>cas($pre,$active));$refusals++;
        $DB::unprepared('DROP TRIGGER synthetic_bad_hook ON environment_variables');
        $DB::unprepared('DROP FUNCTION synthetic_bad_hook()');
    }
    resetRows();varRow('UNRELATED','synthetic-only');
    refuse(fn()=>$m::inspect('synthetic-app-15'));$refusals++;
    $preview=varRow('OXSTEED_DEK_KEYRING','preview',true);
    $prod=varRow('OXSTEED_DEK_KEYRING',$original,false);
    $DB::table('environment_variables')->where('id',$prod->id)->update(['is_buildtime'=>true]);
    refuse(fn()=>$m::inspect('synthetic-app-15'));$refusals++;
    $DB::table('environment_variables')->where('id',$prod->id)->update(['is_buildtime'=>false]);
    $DB::table('environment_variables')->insert(['uuid'=>'synthetic-duplicate','key'=>'OXSTEED_DEK_KEYRING','resourceable_type'=>\App\Models\Application::class,'resourceable_id'=>15,'is_preview'=>false]);
    refuse(fn()=>$m::inspect('synthetic-app-15'));$refusals++;
    // Actual model and schema identity checks passed, output counts only.
    ob_end_clean();
    echo json_encode(['ok'=>true,'nativeLaravelModel'=>true,'pgMajor'=>15,'verifiedModelSourceCount'=>4,
      'successfulSameRowPhaseMutations'=>$mutations,'refusalsWithoutChanges'=>$refusals,'previewPresentAndAbsent'=>true,
      'rawCiphertextVerified'=>true,'unrelatedAndPreviewRowsByteEqual'=>true,'shownOnceTrueAndFalsePreserved'=>true,'composeCacheInvalidations'=>$cache,
      'unexpectedTriggerEffectRolledBack'=>true,'ownerAuthorityVerified'=>false,'runtimeRestartVerified'=>false],JSON_THROW_ON_ERROR)."\n";
} catch(Throwable $e) {
    while(ob_get_level()>0)ob_end_clean();
    fwrite(STDERR,"NATIVE SYNTHETIC FIXTURE REFUSED: ".get_class($e)." line ".$e->getLine()."\n");
    exit(1);
}
