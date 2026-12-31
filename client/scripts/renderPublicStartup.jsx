import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {HelmetProvider} from 'react-helmet-async';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {I18nextProvider} from 'react-i18next';
import i18next from 'i18next';
import {AuthContext} from '../src/context/AuthContext';
import {LanguageContext} from '../src/context/LanguageContext';
import {ThemeContext} from '../src/context/ThemeContext';
import {CookieConsentContext} from '../src/context/CookieConsentContext';
import {LANGUAGES} from '../src/i18n/languages.mjs';
import HomePage from '../src/pages/HomePage';
import Login from '../src/pages/Login';
import JoinPage from '../src/pages/JoinPage';
import ThemeToggle from '../src/components/ThemeToggle';
import fs from 'node:fs';

// Build-only anonymous presentation. Actual route components remain the
// source of markup; effects, API writes, and browser/session state never run.
const noAction=()=>{throw new Error('Static startup preview is not interactive')};
const catalog=(language,namespace)=>JSON.parse(fs.readFileSync(namespace==='translation'?`src/locales/${language}.json`:`src/i18n/locales/${language}/common.json`,'utf8'));
(async()=>{
 const previews={},loading={},recovery={},navigation={},navLinks={};
 for(const {code:language} of LANGUAGES){
 const instance=i18next.createInstance();
 const resources=Object.fromEntries([...new Set(['en',language])].map(code=>[code,{translation:catalog(code,'translation'),common:catalog(code,'common')}]));
 loading[language]=resources[language].common?.actions?.loading||resources.en.common?.actions?.loading||'Loading';
 await instance.init({lng:language,fallbackLng:'en',resources,ns:['translation','common'],defaultNS:'translation',fallbackNS:['common'],interpolation:{escapeValue:false}});
 recovery[language]={title:instance.t('errorBoundary.title'),message:instance.t('errorBoundary.message'),retry:instance.t('errorBoundary.tryAgain')};
 for(const [route, Component] of [['/',HomePage],['/login',Login],['/join',JoinPage]]){
 const render=()=>renderToStaticMarkup(<HelmetProvider><QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={instance}><MemoryRouter initialEntries={[route]}><LanguageContext.Provider value={{language,preferredLanguage:language,availableLanguages:LANGUAGES,setLanguage:noAction,setPreferredLanguage:noAction}}><ThemeContext.Provider value={{isDark:false,toggleTheme:noAction}}><AuthContext.Provider value={{user:null,loading:false,initialized:true,hasHelperAccess:false,login:noAction,setUser:noAction}}><CookieConsentContext.Provider value={{openSettings:noAction,showBanner:false,showSettings:false,preferences:null}}><Component staticPreview/></CookieConsentContext.Provider></AuthContext.Provider></ThemeContext.Provider></LanguageContext.Provider></MemoryRouter></I18nextProvider></QueryClientProvider></HelmetProvider>);
 globalThis.__oxPreviewMobile=false;
 let html=render();
 if(route==='/'){
   const navbar=/<nav data-nav-disclosure[^>]*>[\s\S]*?<\/nav>/;
   globalThis.__oxPreviewMobile=true;
   const mobile=render().match(navbar)?.[0];
   if(!mobile||!navbar.test(html))throw new Error('Missing responsive navbar preview');
   html=html.replace(navbar,desktop=>`<div class="ox-preview-wide-nav">${desktop}</div><div class="ox-preview-narrow-nav">${mobile}</div>`);
 }
 globalThis.__oxPreviewMobile=false;
 // The toggle's actual two icons are rendered from its shared component;
 // CSS selects the stored theme before the browser context mounts.
 const darkToggle=renderToStaticMarkup(<I18nextProvider i18n={instance}><ThemeContext.Provider value={{isDark:true,toggleTheme:noAction}}><ThemeToggle/></ThemeContext.Provider></I18nextProvider>);
 html=html.replace(/<button\b[^>]*class="ox-theme-toggle"[^>]*>[\s\S]*?<\/button>/g,light=>
   light.replace('class="ox-theme-toggle"','class="ox-theme-toggle ox-preview-theme-light"')+
   darkToggle.replace('class="ox-theme-toggle"','class="ox-theme-toggle ox-preview-theme-dark"'));
 // Preserve all actually presented anchor destinations as trusted build
 // metadata before stripping links. Home's search controls also navigate
 // to these three dynamic destinations; its footer is not in the preview.
 const visible=html.replace(/<footer\b[\s\S]*?<\/footer>/gi,'').replace(/<script\b[\s\S]*?<\/script>/gi,'');
 // Mark trusted navbar anchors only, so the server can omit links that the
 // existing anonymous sector projection hides from the starter navigation.
 // Main content CTA visibility remains exactly as the real route component.
 const navPaths=[...visible.matchAll(/<nav\b[^>]*>[\s\S]*?<\/nav>/g)].flatMap(match=>[...match[0].matchAll(/<a\b[^>]*\bhref="(\/[^"?#]*)/g)].map(a=>a[1]));
 navLinks[route]=[...new Set([...(navLinks[route]||[]),...navPaths])];
 html=html.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/g,nav=>nav.replace(/<a\b[^>]*>/g,a=>{
   const destination=a.match(/\bhref="(\/[^"?#]*)/)?.[1];
   return destination&&/^\/[a-zA-Z0-9/_-]*$/.test(destination)?a.replace(/>$/,` data-ox-preview-nav="${destination}">`):a;
 }));
 navigation[route]=[...new Set([...(navigation[route]||[]), ...(route==='/'?['/helpers','/jobs','/discover']:[]), ...[...visible.matchAll(/<a\b[^>]*\bhref="(\/[^"?#]*)/g)].map(match=>match[1]).filter(value=>!value.startsWith('//'))])];
 // Discard the footer (below initial viewport) and make this visual-only
 // snapshot structurally incapable of posting, navigating, or autofilling.
 const staticHtml=html.replace(/<script\b[\s\S]*?<\/script>/gi,'').replace(/<footer\b[\s\S]*?<\/footer>/g,'')
 .replace(/<\/?form\b/g,match=>match.replace('form','div'))
 .replace(/\s(?:id|for|name|autocomplete|autoComplete|href|action|target|data-track|data-track-private)="[^"]*"/gi,'')
 // A noninteractive select cannot open; retain only its displayed option,
 // avoiding parsing and styling hundreds of undisplayed country choices.
 .replace(/<select\b[^>]*>[\s\S]*?<\/select>/g,select=>{
   const options=[...select.matchAll(/<option\b[^>]*>[\s\S]*?<\/option>/g)].map(match=>match[0]);
   if(!options.length)return select;
   const selected=options.find(option=>/\sselected(?:=|\s|>)/.test(option))||options[0];
   return select.replace(/<option\b[^>]*>[\s\S]*?<\/option>/g,()=> '').replace('</select>',selected+'</select>');
 })
 .replace(/<(input|select|textarea|button)\b/g,'<$1 disabled=""');
 if(/<script\b|<form\b|<iframe\b|\s(?:href|action|name)="[^"]+"/i.test(staticHtml))throw new Error('Unsafe preview markup: '+route);
 (previews[route]||={})[language]=staticHtml;
 }
 }
 fs.writeFileSync(process.argv[2],JSON.stringify({html:previews,loading,recovery,navigation,navLinks}));
})().catch(e=>{console.error(e);process.exitCode=1});
