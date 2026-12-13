// This packager runs on Windows. Keep the original Unix modes, Mach-O payloads
// and framework symlinks intact without materializing them on NTFS.
import fs from 'node:fs';
import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib';
import assert from 'node:assert/strict';

export function* readZip(file) {
  const end = file.length-22;
  assert.equal(file.readUInt32LE(end),0x06054b50);
  let dir = file.readUInt32LE(end+16);
  for (let i=0;i<file.readUInt16LE(end+10);i++) {
    assert.equal(file.readUInt32LE(dir),0x02014b50);
    const len=file.readUInt16LE(dir+28);
    const name=file.toString('utf8',dir+46,dir+46+len);
    const method=file.readUInt16LE(dir+10);
    const size=file.readUInt32LE(dir+24);
    const mode=file.readUInt16LE(dir+40);
    const crc=file.readUInt32LE(dir+16);
    const loc=file.readUInt32LE(dir+42);
    assert.equal(file.readUInt32LE(loc),0x04034b50);
    assert.ok(method===0 || method===8);
    assert.equal(file[dir+5],3);
    assert.equal(file.readUInt16LE(dir+8)&1,0);
    assert.ok(!name.startsWith('/') && !name.split('/').includes('..'));
    const start=loc+30+file.readUInt16LE(loc+26)+file.readUInt16LE(loc+28);
    const data=file.subarray(start,start+file.readUInt32LE(dir+20));
    yield { name, mode, method, size, crc, data };
    dir+=46+len+file.readUInt16LE(dir+30)+file.readUInt16LE(dir+32);
  }
  assert.equal(dir,end);
}

export function unpack(item) {
  const content = item.method===8 ? inflateRawSync(item.data) : item.data;
  assert.equal(content.length,item.size,item.name);
  assert.equal(crc32(content),item.crc,item.name);
  return content;
}

export function entry(name,content) {
  const bytes = Buffer.from(content);
  return {name, mode:name.endsWith('/') ? 0o40755 : 0o100644, method:bytes.length ? 8 : 0,
    size:bytes.length, crc:crc32(bytes), data:bytes.length ? deflateRawSync(bytes) : bytes};
}

export function writeZip(filename,items) {
  const fd=fs.openSync(filename,'w');
  const records=[],names=new Set();
  let pos=0;
  function write(bytes) {
    let offset=0;
    while(offset<bytes.length) offset+=fs.writeSync(fd,bytes,offset,bytes.length-offset);
    pos+=offset;
  }
  try {
    for(const item of items) {
      assert.ok(!names.has(item.name),item.name);
      names.add(item.name);
      const name=Buffer.from(item.name);
      const local=Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50);
      local.writeUInt16LE(20,4);
      local.writeUInt16LE(0x800,6);
      local.writeUInt16LE(item.method,8);
      local.writeUInt16LE(0x5d8d,12);
      local.writeUInt32LE(item.crc,14);
      local.writeUInt32LE(item.data.length,18);
      local.writeUInt32LE(item.size,22);
      local.writeUInt16LE(name.length,26);
      const central=Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50);
      central.writeUInt16LE(0x0314,4);
      local.copy(central,6,4);
      central.writeUInt16LE(item.mode,40);
      central.writeUInt32LE(pos,42);
      records.push(central,name);
      write(local);
      write(name);
      write(item.data);
    }
    const start=pos;
    write(Buffer.concat(records));
    const end=Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(names.size,8);
    end.writeUInt16LE(names.size,10);
    end.writeUInt32LE(pos-start,12);
    end.writeUInt32LE(start,16);
    write(end);
  } finally { fs.closeSync(fd); }
}
