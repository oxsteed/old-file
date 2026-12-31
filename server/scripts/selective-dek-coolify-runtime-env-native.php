<?php
declare(strict_types=1);
// Synthetic fixture ONLY. Native models are from exact cached image; no live
// application configuration, database, volumes, key, provider, host network.
umask(0077);
ini_set('display_errors','0');
ini_set('log_errors','0');
ob_start();
try {
    $models=[
      '/var/www/html/app/Models/EnvironmentVariable.php'=>'cd195d2102d6279a01e35caff335d2b06c122e1dd69bf69fb9610344a3b57102',
      '/var/www/html/app/Models/Application.php'=>'d073d29146f37fd6eb7a995685fd0dcc9b1673d35801a473676c184c14bc3c8b',
      '/var/www/html/app/Traits/Auditable.php'=>'86c4a855e7add9a909a1269d2d7f393e1212c69e00a3fc74b9908496fbc7ec97',
      '/fixture/selectiveDekCoolifyMutation.php'=>'aaf1bf9412184177a328a7d650ee883b26957b41440703fb57cae29caf5dbfcb',
      '/var/www/html/app/Jobs/ApplicationDeploymentJob.php'=>'c5e42172329405eea2ec9baca62ad75322d63b066eb08a8cde3904fc033c3831',
      '/var/www/html/app/Traits/HasSecretManager.php'=>'613da63b8f035438dff52e79ead219f6dcc710a591fae793fa19e7d5fed2c413',
      '/var/www/html/bootstrap/helpers/docker.php'=>'a26b0e91d654dc28ea831812e71a36769f7884c02db1a3c6aa66d0e36014b90d',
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
    // Override unrelated generated metadata only, not native runtime query
    // or serialization. No deployed job, shell or SSH call.
    class FixtureSerializationJob extends \App\Jobs\ApplicationDeploymentJob {
        protected function generate_coolify_env_variables(bool $forBuildTime=false): \Illuminate\Support\Collection {
            return collect(['SYNTHETIC_METADATA'=>'fixture']);
        }
    }
    $yaml=<<<'YAML'
services:
  test:
    image: synthetic-unrun-placeholder
    environment:
      OXSTEED_DEK_KEYRING: ${OXSTEED_DEK_KEYRING}
YAML;
    function generated($yaml):array{
        $a=\App\Models\Application::query()->where('id',15)->sole();
        $settings=new \App\Models\ApplicationSetting();
        $settings->setRawAttributes(['is_static'=>false,'is_env_sorting_enabled'=>true,'is_raw_compose_deployment_enabled'=>false]);
        $a->setRelation('settings',$settings);$a->setRelation('environment',null);$a->setRelation('destination',null);
        $server=new \App\Models\Server();$a->setRelation('server',$server);
        $a->setRawAttributes(array_replace($a->getRawOriginal(),['docker_compose_raw'=>$yaml,'ports_exposes'=>'5000']));
        $j=(new ReflectionClass(FixtureSerializationJob::class))->newInstanceWithoutConstructor();
        $base=new ReflectionClass(\App\Jobs\ApplicationDeploymentJob::class);
        foreach(['application'=>$a,'mainServer'=>$server,'build_pack'=>'dockercompose','pull_request_id'=>0] as $k=>$v)
            $base->getProperty($k)->setValue($j,$v);
        return $base->getMethod('generate_runtime_environment_variables')->invoke($j)->all();
    }
    $records=[];$i=0;
    foreach([false,true] as $legacyEscaping){
        resetRows();$DB::table('applications')->where('id',15)->update(['docker_compose'=>$yaml]);
        $preview=varRow('OXSTEED_DEK_KEYRING','',true,false);
        $prod=varRow('OXSTEED_DEK_KEYRING',$original,false,false);
        varRow('UNRELATED','synthetic-other',false,false);
        $DB::table('environment_variables')->where('id',$prod->id)->update(['uses_legacy_escaping'=>$legacyEscaping]);
        $old=generated($yaml);$pre=$m::inspect('synthetic-app-15');f($pre['production_is_shown_once']===false);
        foreach([$compat,$active] as $replacement){
            $r=cas($pre,$replacement);$new=generated($yaml);
            f($DB::table('applications')->where('id',15)->value('docker_compose')===$yaml);
            $keys=array_values(array_filter($new,fn($line)=>str_starts_with($line,'OXSTEED_DEK_KEYRING=')));
            $oldkeys=array_values(array_filter($old,fn($line)=>str_starts_with($line,'OXSTEED_DEK_KEYRING=')));
            f(count($keys)===1&&count($oldkeys)===1&&$keys[0]!==$oldkeys[0]);
            $other=fn($list)=>array_values(array_filter($list,fn($line)=>!str_starts_with($line,'OXSTEED_DEK_KEYRING=')));
            f($other($old)===$other($new)&&$preview->fresh()->value==='');
            $file='/output/fixture-'.$i.'.env';$env=implode("\n",$new);f(file_put_contents($file,$env)!==false);
            $records[]=['index'=>$i,'legacyEscaping'=>$legacyEscaping,'expectedRingSha256'=>hash('sha256',$replacement),
                'envSha256'=>hash('sha256',$env),'cacheUnchanged'=>true,'shownOnce'=>false];
            $i++;$old=$new;$pre=$m::inspect('synthetic-app-15');
        }
    }
    f(file_put_contents('/output/compose.yml',$yaml)!==false);
    ob_end_clean();echo json_encode(['ok'=>true,'records'=>$records,'nativeRuntimeGeneratorVerified'=>true],JSON_THROW_ON_ERROR)."\n";
} catch(Throwable $e){
    while(ob_get_level()>0)ob_end_clean();
    fwrite(STDERR,"NATIVE SERIALIZATION REFUSED: ".get_class($e)." line ".$e->getLine()."\n");
    exit(1);
}
