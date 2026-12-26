import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readDiscoverScope, discoverCoordinates, discoverApiParams, discoverHref, savedDiscoverScope, safeDiscoverHref } from '../src/utils/discoverSearchScope.js';

const source=fs.readFileSync(new URL('../src/pages/DiscoverPage.jsx',import.meta.url),'utf8');
const scope=text=>readDiscoverScope(new URLSearchParams(text));

test('Discover generations and exact audience key reject late and obsolete reads',()=>{
  assert.match(source,/const requestGeneration=useRef\(0\)/);
  assert.match(source,/const generation=\+\+requestGeneration\.current/);
  assert.match(source,/current\(\)&&generation===requestGeneration\.current/);
  assert.match(source,/if\(!valid\(\)\)return/);
  assert.match(source,/currentAuthEpoch\(\),featureAccess\?\.previewAs/);
  assert.match(source,/SearchResults key=\{`\$\{accessKey\}:\$\{text\}:\$\{rerun\}`\}/);
  assert.match(source,/alert.*loadFailed|alertsLoadFailed/i);
});

test('Discover explicit city, state, type, query and coordinate scope survive URL round trip',()=>{
  const original=scope('q=++pipe+repair++&radius=25&type=helper&city=Somewhere&state=FL&lat=27.9&lng=-82.5');
  assert.deepEqual(discoverApiParams(original),{
    q:'pipe repair',radius:25,type:'helper',lat:'27.9',lng:'-82.5',city:'Somewhere',state:'FL',
  });
  assert.deepEqual(scope(discoverHref(original).split('?')[1]),original);
  assert.deepEqual(discoverApiParams(scope('location=Miami%2C+FL&radius=75&type=job')),{radius:75,type:'job',location:'Miami, FL'});
});

test('coordinates reject missing, malformed, zero-zero or out-of-range pairs rather than widening search',()=>{
  for(const pair of [[null,null],['',''],[0,0],[91,0],[27,181],['0x1',2],[false,4],[23,'NaN']])assert.equal(discoverCoordinates(...pair),null);
  assert.deepEqual(discoverCoordinates(0,45),{lat:0,lng:45});
  for(const text of ['lat=0&lng=0','lat=27','city=Miami','state=FL','lat=91&lng=1'])assert.equal(scope(text).invalid,true);
  assert.equal(scope('q=repair').invalid,false);
});

test('saved alerts reopen their own persisted scope, never current type or text location',()=>{
  const saved=savedDiscoverScope({query:'electrician',radius_miles:200,lat:'51.501',lng:'-0.14'});
  assert.equal(discoverHref(saved),'/discover?q=electrician&radius=150&lat=51.501&lng=-0.14');
  assert.equal(discoverHref(savedDiscoverScope({query:'carpentry',radius_miles:1,lat:null,lng:null})),'/discover?q=carpentry&radius=5');
  assert.equal(savedDiscoverScope({query:'carpentry',radius_miles:25,lat:0,lng:0}),null);
  assert.equal(savedDiscoverScope({query:'carpentry',radius_miles:25,lat:1,lng:null}),null);
});

test('only internal relative listing URLs may become navigation or map destinations',()=>{
  assert.equal(safeDiscoverHref('/tool-rentals?openTool=123'),'/tool-rentals?openTool=123');
  for(const path of ['//example.test','https://example.test','/\\example.test','/\nexternal',null])assert.equal(safeDiscoverHref(path),null);
});
