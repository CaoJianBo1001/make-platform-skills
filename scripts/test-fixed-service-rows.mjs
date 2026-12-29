import test from 'node:test';
import assert from 'node:assert/strict';
import { observeFixedRows } from '../skills/make-app-permission/scripts/fixed-service-rows.mjs';

const target={id:'grid-pane',component:'OrderTable'};
function harness(marker='chosen'){
  const canvas={isConnected:true};
  const box={isConnected:true,querySelectorAll:selector=>selector==='canvas'?[canvas]:[]};
  const root={querySelectorAll:selector=>selector==='#grid-pane' && box.isConnected?[box]:[]};
  const instance={canvas,table:{},getTableData(){return this.table?[{title:marker}]:undefined;}};
  canvas.grid=instance;
  const tracker=observeFixedRows({rowTable:{...target,instance:node=>node.grid}});
  function hide(){box.isConnected=false;canvas.isConnected=false;}
  return {tracker,instance,root,box,hide};
}

test('only the actual table data and disposal can witness a denied read',()=>{
  const {tracker,instance,root,hide}=harness();
  tracker.visible(root,'chosen');
  hide();
  instance.table=null;
  tracker.denied(root);
  tracker.denied(root);
  tracker.finish();
  assert.equal(observeFixedRows({}),undefined);
});

test('reject a nearby marker, a different canvas, a retained table or an incomplete challenge',()=>{
  const {tracker,instance,root,box,hide}=harness();
  assert.throws(()=>tracker.visible(root,'other'),/row marker/);
  const canvas=instance.canvas;
  instance.canvas={};
  assert.throws(()=>tracker.visible(root,'chosen'),/canvas instance/);
  instance.canvas=canvas;
  tracker.visible(root,'chosen');
  assert.throws(()=>tracker.denied(root),/retained/);
  hide();
  assert.throws(()=>tracker.denied(root),/retained/);
  instance.table=null;
  tracker.denied(root);
  assert.throws(()=>tracker.finish(),/incomplete/);
  box.isConnected=true;
  assert.throws(()=>tracker.denied(root),/retained/);
});

test('a reauthorized table must use a fresh instance and discard the old data',()=>{
  const {tracker,instance,root,box,hide}=harness();
  tracker.visible(root,'chosen');
  hide();
  instance.table=null;
  tracker.denied(root);
  tracker.denied(root);
  box.isConnected=true;
  instance.canvas.isConnected=true;
  instance.table={};
  instance.getTableData=()=>[{title:'fresh'}];
  assert.throws(()=>tracker.visible(root,'fresh'),/retained/);
  assert.throws(()=>observeFixedRows({rowTable:{component:'RowsTable',instance(){}}}),/invalid row/);
});

test('a remounted canvas needs its own denial and disposal before the proof is complete',()=>{
  const first=harness(), second=harness('fresh');
  const {tracker}=first;
  tracker.visible(first.root,'chosen');
  first.hide();
  first.instance.table=null;
  tracker.denied(first.root);
  tracker.denied(first.root);
  tracker.visible(second.root,'fresh');
  assert.throws(()=>tracker.finish(),/incomplete/);
  second.hide();
  assert.throws(()=>tracker.denied(second.root),/retained/);
  second.instance.table=null;
  assert.throws(()=>tracker.finish(),/incomplete/);
  tracker.denied(second.root);
  tracker.finish();
  first.instance.table={};
  assert.throws(()=>tracker.finish(),/incomplete/);
});
