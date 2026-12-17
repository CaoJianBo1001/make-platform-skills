import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import {
  DESIGN_LINK_MAX_DECODED_LENGTH, DESIGN_PLAN_CAPABILITIES, parseDesignLink,
  validateDesignLinkPayload, validateDesignPlan,
} from '../assets/design-plan/contract.mjs';

const hosts = ['https://make.qfei.cn', 'https://test-make.qtech.cn'];
const local = ({ protocol, hostname }) =>
  ['http:', 'https:'].includes(protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const sizeLimit = 1024 * 1024;
const hostCapabilityFields = ['capabilities', 'controlRoles', 'navigationModes'];

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngColorTypes = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { channels: 3, depths: [8, 16] },
  3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] },
  6: { channels: 4, depths: [8, 16] },
};
// Each pass specifies its origin and the distance between samples on each axis.
const pngPlainPass = [[0, 0, 1, 1]];
const pngAdam7Passes = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
];
const pngDecodedSizeLimit = 64 * 1024 * 1024;
const pngCrcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function pngCrc(bytes, from, to) {
  let crc = 0xffffffff;
  for (let index = from; index < to; index++) crc = (crc >>> 8) ^ pngCrcTable[(crc ^ bytes[index]) & 255];
  return (~crc) >>> 0;
}

function validatePngScanlines(chunks, passes, width, height, bitsPerPixel) {
  const rows = passes.filter(([x, y]) => x < width && y < height).map(([x, y, dx, dy]) => ({
    count: Math.ceil((height - y) / dy),
    stride: 1 + Math.ceil(Math.ceil((width - x) / dx) * bitsPerPixel / 8),
  }));
  const expected = rows.reduce((length, { count, stride }) => length + count * stride, 0);
  if (expected > pngDecodedSizeLimit) return false;
  let scanlines;
  try {
    scanlines = inflateSync(Buffer.concat(chunks), { maxOutputLength: expected });
  } catch {
    return false;
  }
  if (scanlines.length !== expected) return false;
  let offset = 0;
  for (const { count, stride } of rows) {
    for (let row = 0; row < count; row++, offset += stride) {
      if (scanlines[offset] > 4) return false;
    }
  }
  return true;
}

function isPng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature) ||
    bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') return false;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29);
  const format = pngColorTypes[color];
  if (!width || !height || !format?.depths.includes(depth) || compression || filter || interlace > 1) return false;
  const chunks = [];
  let hasPalette = false;
  let dataClosed = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const chunk = bytes.toString('latin1', offset + 4, offset + 8);
    const dataEnd = offset + 8 + size;
    if (dataEnd + 4 > bytes.length || pngCrc(bytes, offset + 4, dataEnd) !== bytes.readUInt32BE(dataEnd)) return false;
    switch (chunk) {
      case 'IHDR':
        if (offset !== 8) return false;
        break;
      case 'PLTE':
        if (hasPalette || chunks.length || color === 0 || color === 4 ||
          !size || size % 3 || size / 3 > (color === 3 ? 2 ** depth : 256)) return false;
        hasPalette = true;
        break;
      case 'IDAT':
        if (dataClosed || (color === 3 && !hasPalette)) return false;
        chunks.push(bytes.subarray(offset + 8, dataEnd));
        break;
      case 'IEND':
        return size === 0 && dataEnd + 4 === bytes.length && chunks.length > 0 &&
          validatePngScanlines(chunks, interlace ? pngAdam7Passes : pngPlainPass, width, height, depth * format.channels);
      default:
        // Unknown ancillary chunks can be skipped. Unknown critical chunks cannot be decoded.
        if ((bytes[offset + 4] & 0x20) === 0) return false;
        if (chunks.length) dataClosed = true;
    }
    offset = dataEnd + 4;
  }
  return false;
}

function isJpeg(bytes) {
  const trailer = bytes.length - 2;
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(trailer) !== 0xffd9) return false;
  let hasFrame = false;
  for (let offset = 2; offset < trailer;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset += 1; // Marker fill bytes.
    const marker = bytes[offset++];
    if (marker === 0x01) continue; // Standalone TEM marker.
    if (marker < 0xc0 || marker >= 0xd0 && marker <= 0xd9 || offset + 2 > trailer) return false;
    const size = bytes.readUInt16BE(offset);
    if (size < 2 || offset + size > trailer) return false;
    // Require the outer picture's frame and first scan. Metadata can itself contain a JPEG thumbnail.
    if (marker === 0xda) return hasFrame && size >= 8 && offset + size < trailer;
    if (marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) hasFrame ||= size >= 11;
    offset += size;
  }
  return false;
}

function gifColorTableSize(flags) {
  return flags & 0x80 ? 3 * (2 << (flags & 7)) : 0;
}

function isGif(bytes) {
  if (bytes.length < 14 || !['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))) return false;
  let hasImage = false;
  let offset = 13 + gifColorTableSize(bytes[10]);
  while (offset < bytes.length) {
    const block = bytes[offset++];
    if (block === 0x3b) return hasImage && offset === bytes.length;
    if (block === 0x21) {
      offset += 1; // Extension label.
    } else if (block === 0x2c) {
      if (offset + 9 >= bytes.length) return false;
      offset += 10 + gifColorTableSize(bytes[offset + 8]); // Image descriptor, optional table and LZW code size.
      if (offset >= bytes.length || bytes[offset] === 0) return false;
      hasImage = true;
    } else {
      return false;
    }
    while (offset < bytes.length) {
      const size = bytes[offset++];
      if (size === 0) break;
      offset += size;
    }
  }
  return false;
}

function isWebp(bytes) {
  if (bytes.length < 20 || bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.toString('latin1', 8, 12) !== 'WEBP') return false;
  const limit = bytes.readUInt32LE(4) + 8;
  if (limit > bytes.length) return false;
  let offset = 12;
  let hasImageData = false;
  while (offset + 8 <= limit) {
    const chunk = bytes.toString('latin1', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    hasImageData ||= ['VP8 ', 'VP8L', 'ANMF'].includes(chunk) && size > 0;
    offset += 8 + size + size % 2;
  }
  return offset === limit && hasImageData;
}

function readBmffBox(bytes, offset, limit) {
  if (offset + 8 > limit) return undefined;
  const type = bytes.toString('latin1', offset + 4, offset + 8);
  let size = bytes.readUInt32BE(offset);
  let header = 8;
  // ISO BMFF uses 0 for the remaining bytes and 1 for an extended box size.
  if (size === 0) size = limit - offset;
  else if (size === 1) {
    header = 16;
    if (offset + header > limit) return undefined;
    const extendedSize = bytes.readBigUInt64BE(offset + 8);
    if (extendedSize > BigInt(limit - offset)) return undefined;
    size = Number(extendedSize);
  }
  const end = offset + size;
  if (size < header || end > limit) return undefined;
  return { type, payload: offset + header, end };
}

function hasInlineAvifData(bytes, start, end) {
  // A meta box is a FullBox, with four version and flag bytes before its children.
  let hasItemData = false;
  for (let offset = start + 4; offset < end;) {
    const box = readBmffBox(bytes, offset, end);
    if (!box) return false;
    hasItemData ||= box.type === 'idat' && box.end > box.payload;
    offset = box.end;
  }
  return hasItemData;
}

function isAvif(bytes) {
  const brands = ['avif', 'avis'];
  const fileType = readBmffBox(bytes, 0, bytes.length);
  if (fileType?.type !== 'ftyp' || fileType.end - fileType.payload < 8 ||
    (fileType.end - fileType.payload) % 4 !== 0) return false;
  let hasAvifBrand = brands.includes(bytes.toString('latin1', fileType.payload, fileType.payload + 4));
  for (let compatible = fileType.payload + 8; compatible < fileType.end && !hasAvifBrand; compatible += 4) {
    hasAvifBrand = brands.includes(bytes.toString('latin1', compatible, compatible + 4));
  }
  if (!hasAvifBrand) return false;

  let hasImageMetadata = false;
  let hasImageData = false;
  for (let offset = fileType.end; offset < bytes.length;) {
    const box = readBmffBox(bytes, offset, bytes.length);
    if (!box) return false;
    if (box.type === 'meta') {
      hasImageMetadata ||= box.end - box.payload > 4;
      hasImageData ||= hasInlineAvifData(bytes, box.payload, box.end);
    } else if (box.type === 'moov') {
      hasImageMetadata ||= box.end > box.payload;
    } else if (box.type === 'mdat') {
      hasImageData ||= box.end > box.payload;
    }
    offset = box.end;
  }
  return hasImageMetadata && hasImageData;
}

// Inspect file bytes rather than trusting an extension or the response's Content-Type.
const imageFormats = {
  '.png': isPng,
  '.jpg': isJpeg,
  '.jpeg': isJpeg,
  '.gif': isGif,
  '.webp': isWebp,
  '.avif': isAvif,
};

function sourceLink(value) {
  const url = new URL(value);
  const designer = /^\/design\/?$|^\/design\/(?:index|prototype)(?:\.html|\/)?$/.test(url.pathname);
  const standalone = /^\/$|^\/(?:index|prototype)(?:\.html|\/)?$/.test(url.pathname);
  if (url.username || url.password || !(hosts.includes(url.origin) && designer || local(url) && (designer || standalone))) {
    throw new Error('MakeDesign 方案入口不受支持');
  }
  return url;
}

function readPlanFromLink(value) {
  const { encoded } = parseDesignLink(value);
  let payload;
  try {
    const input = Buffer.from(encoded, 'base64url');
    if (input.toString('base64url') !== encoded) throw new Error();
    const { buffer, engine } = inflateSync(input, {
      info: true, maxOutputLength: DESIGN_LINK_MAX_DECODED_LENGTH - 1,
    });
    if (engine.bytesWritten !== input.length) throw new Error();
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer));
  } catch {
    throw new Error('MakeDesign 方案链接数据损坏或过大，请重新复制方案链接');
  }
  return validateDesignLinkPayload(payload);
}

function checkAssets(plan, url) {
  if (plan.illustration === undefined) return;
  const illustration = plan.illustration;
  let asset;
  try {
    asset = new URL(illustration.asset);
  } catch {
    throw new Error('MakeDesign 插图资源地址无效');
  }
  const root = url && /^\/design(?:\/|$)/.test(url.pathname) ? '/design/assets/' : '/assets/';
  const sameDeployment = url ? asset.origin === url.origin && asset.pathname.startsWith(root) :
    hosts.includes(asset.origin) && asset.pathname.startsWith('/design/assets/') ||
    local(asset) && /^\/(?:design\/)?assets\//.test(asset.pathname);
  if (!sameDeployment || asset.username || asset.password || !Object.hasOwn(imageFormats, extname(asset.pathname).toLowerCase()) ||
    illustration.sha256 !== undefined && !/^[a-f0-9]{64}$/i.test(illustration.sha256)) {
    throw new Error('MakeDesign 插图资源必须是同部署且受支持的静态图片');
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function validateHostOptions(options) {
  for (const option of hostCapabilityFields) {
    const values = options[option];
    if (values !== undefined && (!Array.isArray(values) || values.some((value) => typeof value !== 'string'))) {
      throw new Error('项目能力清单无效：' + option);
    }
  }
}

function supportedCliOptions(options) {
  validateHostOptions(options);
  return {
    ...options,
    capabilities: options.capabilities?.filter((capability) => DESIGN_PLAN_CAPABILITIES.includes(capability)),
  };
}

function createSnapshot(designPlan) {
  const normalized = canonical(designPlan);
  const revision = 'sha256:' + createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  return { revision, designPlan: normalized };
}

function snapshotFromValidatedPlan(designPlan, options, url) {
  checkAssets(designPlan, url);
  const unavailable = designPlan.requiredCapabilities.filter((item) =>
    !(options.capabilities ?? DESIGN_PLAN_CAPABILITIES).includes(item));
  if (unavailable.length) throw new Error('项目不支持 MakeDesign 方案所需能力：' + unavailable.join('、'));
  if (options.navigationModes && !options.navigationModes.includes(designPlan.layout.navigation.mode)) {
    throw new Error('项目不支持所选导航方式：' + designPlan.layout.navigation.mode);
  }
  if (options.controlRoles) {
    for (const region of designPlan.layout.framework?.regions ?? []) {
      for (const item of region.items) {
        if (item.kind === 'control' && !options.controlRoles.includes(item.role)) {
          throw new Error('区域 ' + region.id + ' 未绑定所选控件：' + item.role);
        }
      }
    }
  }
  return createSnapshot(designPlan);
}

function normalizeSnapshot(input, options, url) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('缺少 MakeDesign 方案交接');
  validateHostOptions(options);
  const wrapped = Object.hasOwn(input, 'designPlan');
  const designPlan = validateDesignPlan(wrapped ? input.designPlan : input);
  const snapshot = snapshotFromValidatedPlan(designPlan, options, url);
  if (wrapped && Object.hasOwn(input, 'revision') && input.revision !== snapshot.revision) throw new Error('方案修订摘要校验失败');
  return snapshot;
}

export function importDesignPlan(input, options = {}) {
  const url = options.sourceUrl === undefined ? undefined : sourceLink(options.sourceUrl);
  if (url) parseDesignLink(url);
  return normalizeSnapshot(input, options, url);
}

function parseArguments(args) {
  const [link, outputFlag, output, ...rest] = args;
  const [capabilitiesFlag, capabilitiesFile] = rest;
  if (!link || link === '-' || outputFlag !== '--output' || !output) {
    throw new Error('用法：import-design-plan.mjs <复制的方案链接> --output <项目快照路径> [--host-capabilities <JSON>]');
  }
  if (rest.length && (rest.length !== 2 || capabilitiesFlag !== '--host-capabilities' || !capabilitiesFile)) {
    throw new Error('MakeDesign 导入参数不完整或重复');
  }
  return { link, output, capabilitiesFile };
}

function readJson(file) {
  const bytes = readFileSync(file);
  if (bytes.length > sizeLimit) throw new Error('MakeDesign 方案 JSON 超过允许大小');
  return JSON.parse(bytes);
}

function readHostManifest(file) {
  const manifest = readJson(file);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
    Object.keys(manifest).some((field) => !hostCapabilityFields.includes(field))) {
    throw new Error('项目能力清单无效：需要只包含 capabilities、controlRoles、navigationModes 的 JSON 对象');
  }
  return manifest;
}

function writeAtomic(file, bytes) {
  const output = resolve(file);
  const directory = dirname(output);
  mkdirSync(directory, { recursive: true });
  const temp = mkdtempSync(join(directory, '.make-design-'));
  try {
    const staging = join(temp, 'snapshot.json');
    writeFileSync(staging, bytes);
    renameSync(staging, output);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const assetSizeLimit = 16 * 1024 * 1024;
const hashBytes = (bytes) => createHash('sha256').update(bytes).digest('hex');

function restoreImageRevision(snapshot, filename) {
  try {
    const previous = importDesignPlan(readJson(filename));
    if (!previous.designPlan.illustration?.sha256) return snapshot;
    const { sha256: _digest, ...oldIllustration } = previous.designPlan.illustration;
    const priorInput = createSnapshot({ ...previous.designPlan, illustration: oldIllustration });
    return priorInput.revision === snapshot.revision
      ? previous
      : snapshot;
  } catch {
    return snapshot;
  }
}

async function downloadImage(fetchImpl, asset) {
  const response = await fetchImpl(asset, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error('MakeDesign 插图资源读取失败');
  const stream = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      if (size > assetSizeLimit) throw new Error('MakeDesign 插图资源超过允许大小');
      chunks.push(value);
    }
  } finally {
    await stream.cancel().catch(() => {});
  }
  if (size === 0) throw new Error('MakeDesign 插图资源为空');
  return Buffer.concat(chunks);
}

export async function pinDesignAssets(snapshot, snapshotPath, { fetchImpl = fetch } = {}) {
  return pinSnapshotAssets(importDesignPlan(snapshot), snapshotPath, fetchImpl);
}

async function pinSnapshotAssets(input, snapshotPath, fetchImpl) {
  if (!input.designPlan.illustration) return input;
  const validated = input.designPlan.illustration.sha256 === undefined
    ? restoreImageRevision(input, snapshotPath) : input;
  const image = validated.designPlan.illustration;
  const parent = dirname(resolve(snapshotPath));
  const asset = new URL(image.asset);
  const extension = extname(asset.pathname).toLowerCase();
  const validateImage = imageFormats[extension];
  const entry = (sha256) => ({ sha256, path: 'design-assets/' + sha256 + extension });
  let expected = image.sha256?.toLowerCase();
  if (expected) {
    const existing = entry(expected);
    try {
      const bytes = readFileSync(join(parent, existing.path));
      if (hashBytes(bytes) === expected) {
        if (validateImage(bytes)) return { ...validated, localAssets: { illustration: existing } };
        // A previous hashless import may have assigned a digest to a fallback response.
        if (input.designPlan.illustration.sha256 === undefined) expected = undefined;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const bytes = await downloadImage(fetchImpl, asset.href);
  if (!validateImage(bytes)) throw new Error('MakeDesign 插图内容与声明的图片格式不符');
  const hash = hashBytes(bytes);
  if (expected && expected !== hash) throw new Error('MakeDesign 插图资源摘要校验失败');
  const pinned = entry(hash);
  writeAtomic(join(parent, pinned.path), bytes);
  const resolved = expected ? validated : createSnapshot(
    { ...validated.designPlan, illustration: { ...image, sha256: hash } },
  );
  return { ...resolved, localAssets: { illustration: pinned } };
}

const entryPath = process.argv[1];
if (entryPath && existsSync(entryPath) && import.meta.url === pathToFileURL(realpathSync(entryPath)).href) {
  try {
    const { link, output, capabilitiesFile } = parseArguments(process.argv.slice(2));
    console.error('[make-design] 校验方案交接');
    const manifest = capabilitiesFile ? readHostManifest(capabilitiesFile) : {};
    const url = sourceLink(link);
    const snapshot = snapshotFromValidatedPlan(readPlanFromLink(url), supportedCliOptions(manifest), url);
    const pinned = await pinSnapshotAssets(snapshot, output, fetch);
    writeAtomic(output, JSON.stringify(pinned, null, 2) + '\n');
    console.log(JSON.stringify({ revision: pinned.revision, output: resolve(output) }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
