'use strict';
const {FEATURES,featureKeyForLaunchKey}=require('./access/featureCatalog');
const {SECTORS}=require('./access/sectorCatalog');
const registry=require('./access/featureRegistry');
const {getServerLaunchVisibility}=require('../middleware/launchGate');
const {getVerifiedHiddenRulesForPreview,ruleMatches}=require('./pageVisibility');

// The snapshot can show only the ordinary static guest nav. On custom or
// uncertain policy, keep the existing startup path and let the authoritative
// live projection decide visibility. No additional registry DB lookup is
// required: the normal registry and page visibility caches are reused.
const parts=value=>String(value||'').toLowerCase().split(/[?#]/)[0].split('/').filter(Boolean);
function matches(path,pattern){
  const target=parts(path),route=parts(pattern);
  return route.length<=target.length&&route.every((segment,i)=>segment.startsWith(':')||segment===target[i]);
}
function owns(path,definition){
  return !(definition.clientAllow||[]).some(pattern=>matches(path,pattern)) && (definition.clientRoutes||[]).some(pattern=>matches(path,pattern));
}
async function resolvePublicStartupPolicy(route,actions,navLinks){
  try {
    if(!Array.isArray(actions)||!actions.length||!Array.isArray(navLinks))return {safe:false};
    const hidden=await getVerifiedHiddenRulesForPreview();
    if(!hidden||actions.some(destination=>hidden.some(rule=>ruleMatches(rule,destination))))return {safe:false};
    const features=FEATURES.filter(def=>actions.some(destination=>owns(destination,def)));
    const sectors=SECTORS.filter(def=>actions.some(destination=>owns(destination,def)));
    const discoverKey=route==='/'?featureKeyForLaunchKey('discoverEverything'):null;
    if((features.length||sectors.length||discoverKey)&&!registry.isPublicPreviewPolicySnapshotKnown())return {safe:false};
    const countryRules=registry.getCountryRulesSync();
    const featurePublic=key=>registry.effectiveLevelSync(key)==='public'&&!countryRules.has(key);
    if(route==='/'&&(getServerLaunchVisibility().discoverEverything!==true||!discoverKey||!featurePublic(discoverKey)))return {safe:false};
    if(features.some(def=>!featurePublic(def.key)))return {safe:false};
    if(sectors.some(def=>registry.sectorLevelOf(def.key)!=='public'))return {safe:false};
    // This is the actual live guest sector projection (including starter
    // visibility), not an independently maintained starter rule. Only nav
    // links are narrowed; public, allowed main-page CTAs stay as designed.
    const navSectors=SECTORS.filter(def=>navLinks.some(destination=>owns(destination,def)));
    const hiddenNavigation=[];
    if(navSectors.length){
      const {sectors:projection}=await registry.resolveSectors(null);
      if(!registry.isPublicPreviewPolicySnapshotKnown())return {safe:false};
      for(const destination of navLinks){
        const matched=navSectors.filter(def=>owns(destination,def));
        // All visible candidates agree, or conservatively decline the
        // snapshot if overlapping route prefixes yield different answers.
        const decisions=new Set(matched.map(def=>projection[def.key]?.visible===true));
        if(decisions.size>1)return {safe:false};
        if(decisions.has(false))hiddenNavigation.push(destination);
      }
    }
    return {safe:true,hiddenNavigation};
  } catch {return {safe:false};}
}
module.exports={resolvePublicStartupPolicy};
