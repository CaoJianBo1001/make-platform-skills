import assert from 'node:assert/strict';
import { bareName } from './permission-source-bindings.mjs';

// A text node adjacent to a canvas cannot establish what the table retained.
export function liveTable(root,{id,instance}) {
  const boxes=root.querySelectorAll('#'+id);
  assert.equal(boxes.length,1,'missing or ambiguous row container');
  const box=boxes[0], canvases=box.querySelectorAll('canvas');
  assert.equal(canvases.length,1,'missing or ambiguous table canvas');
  const canvas=canvases[0], grid=instance(canvas);
  assert.ok(canvas.isConnected && grid?.canvas===canvas && grid.table,'unbound canvas instance');
  const rows=grid.getTableData();
  return {box,canvas,grid,row:Array.isArray(rows) && rows.length===1 ? rows[0] : undefined};
}

export function observeFixedRows({rowTable:binding}) {
  if (binding===undefined) return;
  const {id,component,instance}=binding;
  assert.ok(typeof id==='string' && /^[a-zA-Z][\w-]*$/.test(id) && bareName(component) &&
    typeof instance==='function','invalid row table binding');
  const mounts=[];
  let denials=0;
  const cleared=()=>mounts.length && mounts.every(({box,canvas,grid})=>
    !box.isConnected && !canvas.isConnected && grid.table===null && grid.getTableData()===undefined);
  return {
    visible(root,marker) {
      const {box,canvas,grid,row}=liveTable(root,binding);
      assert.ok(row && Object.values(row).includes(marker),'actual table lacks row marker');
      if (mounts.length) assert.ok(denials>=2 && cleared() &&
        mounts.every(old=>grid!==old.grid && !JSON.stringify(row).includes(old.marker)),'previous table retained');
      mounts.push({box,canvas,grid,marker});
      denials=0;
    },
    denied(root) {
      assert.ok(!root.querySelectorAll('#'+id).length && cleared(),'previous table retained');
      denials++;
    },
    finish() {
      // First mount: denial and same-page navigation. Fresh mount: denied form.
      assert.ok(denials>=(mounts.length===1?2:1) && cleared(),'incomplete row challenge');
    },
  };
}
