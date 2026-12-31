import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

// Render the same route components with explicit guest-only providers.
// Dynamic children use their real Suspense fallbacks; never pull feature
// bundles, execute browser bootstrap or contact an API during prerender.
export async function buildPublicStartup(client, outDir) {
  const temp=fs.mkdtempSync(path.join(client,'.public-startup-'));
  try {
    const bundle=path.join(temp,'render.cjs'), output=path.join(outDir,'.vite/public-startup.json');
    await build({
      absWorkingDir:client,entryPoints:['scripts/renderPublicStartup.jsx'],
      outfile:bundle,bundle:true,platform:'node',format:'cjs',packages:'external',
      jsx:'automatic',loader:{'.css':'empty','.svg':'text','.woff2':'empty'},
      define:{'import.meta.env':'{"MODE":"production","PROD":true,"DEV":false,"SSR":true}'},
      plugins:[{name:'static-public-render',setup(plugin){
        plugin.onResolve({filter:/.*/},args=>args.kind==='dynamic-import'?{path:args.path,namespace:'static-lazy'}:undefined);
        plugin.onLoad({filter:/.*/,namespace:'static-lazy'},()=>({contents:'export default function Deferred(){ return null }'}));
        plugin.onLoad({filter:/\/src\/hooks\/useIsMobile\.js$/},args=>({resolveDir:path.dirname(args.path),contents:`
          export { MOBILE_BREAKPOINT_PX, isMobileWidth } from '../utils/mobileBreakpoint.js';
          export function useIsMobile(){return globalThis.__oxPreviewMobile===true}
          export default useIsMobile;
        `}));
        plugin.onLoad({filter:/\/src\/i18n\/index\.js$/},args=>({resolveDir:path.dirname(args.path),contents:`
          import i18next from 'i18next';
          export { LANGUAGES } from './languages.mjs';
          export const detectInitialLanguage=()=> 'en';
          export const ensureLanguageLoaded=()=>Promise.reject(Error('Static preview'));
          export const ensureLegalContentLoaded=ensureLanguageLoaded;
          export const ensureFullHomepageLocales=ensureLanguageLoaded;
          export const hasPartialHomepageLocales=()=>false;
          export const i18nReady=Promise.resolve();
          export const initializeEnglishFallback=ensureLanguageLoaded;
          export default i18next.createInstance();
        `}));
      }}],
    });
    execFileSync(process.execPath,[bundle,output],{cwd:client,env:{...process.env,NODE_ENV:'production'},stdio:'inherit'});
    const manifest=JSON.parse(fs.readFileSync(path.join(outDir,'.vite/manifest.json'),'utf8'));
    const {html,loading,recovery,navigation,navLinks}=JSON.parse(fs.readFileSync(output,'utf8'));
    const styles={};
    for(const [route,key] of [['/','src/pages/HomePage.jsx'],['/login','src/pages/Login.jsx'],['/join','src/pages/JoinPage.jsx']]){
      const seen=new Set(),css=new Set(),visit=k=>{
        if(seen.has(k))return;seen.add(k);
        const entry=manifest[k]; if(!entry)throw Error('Missing route manifest '+k);
        for(const file of entry.css||[])css.add('/'+file);
        for(const child of entry.imports||[])visit(child);
      };
      visit(key); styles[route]=[...css];
    }
    const cssText={};
    for(const href of new Set(Object.values(styles).flat())){
      const source=fs.readFileSync(path.join(outDir,href.slice(1)),'utf8');
      // Critical route styles are only inlined when their exact emitted CSS
      // has no relative URL/import or possible closing-tag sequence. Others
      // remain ordinary same-origin stylesheets.
      if(!/url\s*\(|@import|<\/style/i.test(source))cssText[href]=source;
    }
    fs.writeFileSync(output,JSON.stringify({html,styles,cssText,loading,recovery,navigation,navLinks}));
    // These four authored build-time snippets are the only inline executable
    // scripts authorized by CSP. Never derive hashes from request HTML or
    // include user content/JSON-LD. Hash exact final HTML script bytes.
    const index=fs.readFileSync(path.join(outDir,'index.html'),'utf8');
    const allowed=new Set(['oxs-startup-locale','oxs-startup-manifest','oxs-startup-theme','oxs-startup-preview']);
    const hashes=[];
    for(const match of index.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)){
      const id=match[1].match(/\bid="([^"]+)"/)?.[1];
      if(!allowed.has(id))continue;
      if(/\bsrc\s*=/.test(match[1]))throw Error('Unexpected external startup script '+id);
      allowed.delete(id);
      hashes.push("'sha256-"+createHash('sha256').update(match[2].replace(/\r\n?/g,'\n')).digest('base64')+"'");
    }
    if(allowed.size)throw Error('Missing trusted startup script: '+[...allowed]);
    fs.writeFileSync(path.join(outDir,'.vite/startup-script-hashes.json'),JSON.stringify(hashes));
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}
