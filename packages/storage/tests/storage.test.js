import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  assertSafeStorageKey,
  buildAttachmentDisposition,
  createStorageAdapter,
  LocalStorageAdapter,
  normalizeS3Config,
  resolveStorageDriver,
  S3StorageAdapter,
  sha256Hex,
  StorageError,
} from '../src/index.js';

test('assertSafeStorageKey rejects traversal, slashes, nulls, and control chars', () => {
  assert.equal(assertSafeStorageKey('org123/abc.pdf'), 'org123/abc.pdf');
  for (const bad of ['', '   ', '../secret', 'org/../x', '/etc/passwd', 'a\\b', 'a\0b', 'a\nb']) {
    assert.throws(() => assertSafeStorageKey(bad), (err) => err instanceof StorageError && err.code === 'INVALID_STORAGE_KEY');
  }
});

test('normalizeS3Config validates credentials and auto-infers R2 region & MinIO path-style', () => {
  assert.throws(
    () => normalizeS3Config({}),
    (err) => err instanceof StorageError && err.code === 'STORAGE_CONFIG_ERROR' && err.message.includes('S3_BUCKET'),
  );
  assert.throws(
    () => normalizeS3Config({ bucket: 'b', accessKeyId: 'k', secretAccessKey: 's', endpoint: 'ftp://bad' }),
    (err) => err instanceof StorageError && err.code === 'STORAGE_CONFIG_ERROR',
  );

  const r2 = normalizeS3Config({
    bucket: 'supplysense-docs',
    endpoint: 'https://acct123.r2.cloudflarestorage.com/',
    accessKeyId: 'ak',
    secretAccessKey: 'sk',
  });
  assert.equal(r2.region, 'auto');
  assert.equal(r2.forcePathStyle, false);
  assert.equal(r2.isR2, true);
  assert.equal(r2.endpoint, 'https://acct123.r2.cloudflarestorage.com');

  const minio = normalizeS3Config({
    bucket: 'supplysense-docs',
    endpoint: 'http://127.0.0.1:9000',
    accessKeyId: 'minioadmin',
    secretAccessKey: 'minioadmin',
  });
  assert.equal(minio.region, 'us-east-1');
  assert.equal(minio.forcePathStyle, true);
  assert.equal(minio.isR2, false);

  assert.equal(resolveStorageDriver({}), 'local');
  assert.equal(resolveStorageDriver({ STORAGE_DRIVER: 's3' }), 's3');
  assert.throws(() => resolveStorageDriver({ STORAGE_DRIVER: 'gcs' }), StorageError);
});

test('LocalStorageAdapter supports full upload, sign/verify, inspect, stream, and delete lifecycle', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ss-storage-local-'));
  try {
    const adapter = createStorageAdapter({
      driver: 'local',
      local: { baseDir: tempDir, signingSecret: 'unit-test-secret-key-123456' },
    });
    assert.ok(adapter instanceof LocalStorageAdapter);
    assert.equal((await adapter.verifyConnection()).ok, true);

    const target = await adapter.createUploadTarget({
      documentId: 'doc-1',
      organizationId: 'org-1',
      storageKey: 'org-1/bill.pdf',
      mimeType: 'application/pdf',
      ttlSeconds: 120,
    });
    assert.equal(target.mode, 'signed_api');
    const parsedToken = new URL(`http://localhost${target.url}`).searchParams.get('token');
    assert.equal(
      adapter.verifySignedUploadToken({
        token: parsedToken,
        documentId: 'doc-1',
        organizationId: 'org-1',
        storageKey: 'org-1/bill.pdf',
        mimeType: 'application/pdf',
      }),
      true,
    );
    assert.equal(
      adapter.verifySignedUploadToken({
        token: `${parsedToken}x`,
        documentId: 'doc-1',
        organizationId: 'org-1',
        storageKey: 'org-1/bill.pdf',
        mimeType: 'application/pdf',
      }),
      false,
    );

    const payload = Buffer.from('%PDF-1.4\nhello world\n%%EOF\n');
    const stored = await adapter.putObject('org-1/bill.pdf', payload);
    assert.equal(stored.size, payload.length);
    assert.equal(stored.sha256, sha256Hex(payload));

    const inspected = await adapter.inspectUploadedObject('org-1/bill.pdf', { maxPeekBytes: 8 });
    assert.equal(inspected.exists, true);
    assert.equal(inspected.size, payload.length);
    assert.equal(inspected.sha256, sha256Hex(payload));
    assert.equal(inspected.headerBytes.toString('ascii'), '%PDF-1.4');

    const headOnly = await adapter.statObject('org-1/bill.pdf', { includeHash: false });
    assert.equal(headOnly.exists, true);
    assert.equal(headOnly.sha256, null);

    assert.equal(await adapter.createPresignedDownloadUrl({ storageKey: 'org-1/bill.pdf' }), null);

    const chunks = [];
    for await (const chunk of await adapter.getReadStream('org-1/bill.pdf')) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), payload);

    await adapter.deleteObject('org-1/bill.pdf');
    const missing = await adapter.inspectUploadedObject('org-1/bill.pdf');
    assert.equal(missing.exists, false);
    await assert.rejects(() => adapter.getReadStream('org-1/bill.pdf'), (err) => err.code === 'FILE_NOT_FOUND');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('S3StorageAdapter works against mocked AWS SDK client and handles 404s cleanly', async () => {
  const objects = new Map();
  const mockClient = {
    destroyed: false,
    async send(cmd) {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand') return {};
      if (name === 'PutObjectCommand') {
        objects.set(cmd.input.Key, { body: cmd.input.Body, contentType: cmd.input.ContentType });
        return {};
      }
      if (name === 'HeadObjectCommand') {
        const entry = objects.get(cmd.input.Key);
        if (!entry) {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        return { ContentLength: entry.body.length, ContentType: entry.contentType };
      }
      if (name === 'GetObjectCommand') {
        const entry = objects.get(cmd.input.Key);
        if (!entry) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        return { ContentType: entry.contentType, Body: Readable.from([entry.body]) };
      }
      if (name === 'DeleteObjectCommand') {
        objects.delete(cmd.input.Key);
        return {};
      }
      throw new Error(`Unexpected command: ${name}`);
    },
    destroy() {
      this.destroyed = true;
    },
  };

  const adapter = new S3StorageAdapter(
    { bucket: 'test-bucket', region: 'auto', accessKeyId: 'ak', secretAccessKey: 'sk' },
    {
      client: mockClient,
      signUrlFn: async (_c, cmd, opts) =>
        `https://signed.example/${cmd.input.Bucket}/${cmd.input.Key}?exp=${opts.expiresIn}`,
    },
  );

  assert.equal((await adapter.verifyConnection()).ok, true);
  assert.equal(buildAttachmentDisposition('bad\r\n"name.pdf'), 'attachment; filename="bad___name.pdf"');

  const upload = await adapter.createUploadTarget({
    storageKey: 'org-1/doc.pdf',
    mimeType: 'application/pdf',
    ttlSeconds: 300,
  });
  assert.equal(upload.mode, 'presigned_s3');
  assert.match(upload.url, /test-bucket\/org-1\/doc\.pdf\?exp=300/);

  const buf = Buffer.from('%PDF-1.4\nmock-s3\n%%EOF\n');
  await adapter.putObject('org-1/doc.pdf', buf, { contentType: 'application/pdf' });

  const inspected = await adapter.inspectUploadedObject('org-1/doc.pdf', { maxPeekBytes: 8 });
  assert.equal(inspected.exists, true);
  assert.equal(inspected.size, buf.length);
  assert.equal(inspected.sha256, sha256Hex(buf));
  assert.equal(inspected.headerBytes.toString('ascii'), '%PDF-1.4');
  assert.equal(inspected.contentType, 'application/pdf');

  const dl = await adapter.createPresignedDownloadUrl({
    storageKey: 'org-1/doc.pdf',
    fileName: 'invoice.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(dl.mode, 'presigned_s3');
  assert.equal(dl.method, 'GET');

  await adapter.deleteObject('org-1/doc.pdf');
  const afterDel = await adapter.statObject('org-1/doc.pdf');
  assert.equal(afterDel.exists, false);
  await assert.rejects(
    () => adapter.getReadStream('org-1/doc.pdf'),
    (err) => err instanceof StorageError && err.statusCode === 404,
  );
  await adapter.close();
  assert.equal(mockClient.destroyed, true);
});

test('S3StorageAdapter works end-to-end with real AWS SDK v3 SigV4 HTTP presigned PUT/GET/HEAD/DELETE', async () => {
  const store = new Map();
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const key = decodeURIComponent(reqUrl.pathname.replace(/^\/+/, ''));

    if (req.method === 'HEAD') {
      // Bucket check (`/<bucket>` or `/<bucket>/`) vs object check (`/<bucket>/<key>`)
      const normalized = key.replace(/\/+$/, '');
      if (normalized === 'supplysense-test') {
        res.writeHead(200);
        return res.end();
      }
      const entry = store.get(key);
      if (!entry) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, {
        'Content-Length': String(entry.body.length),
        'Content-Type': entry.contentType || 'application/octet-stream',
      });
      return res.end();
    }

    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        store.set(key, {
          body: Buffer.concat(chunks),
          contentType: req.headers['content-type'] || 'application/octet-stream',
        });
        res.writeHead(200, { ETag: '"mock-etag"' });
        res.end();
      });
      return;
    }

    if (req.method === 'GET') {
      const entry = store.get(key);
      if (!entry) {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        return res.end('<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>');
      }
      res.writeHead(200, {
        'Content-Length': String(entry.body.length),
        'Content-Type': entry.contentType || 'application/octet-stream',
      });
      return res.end(entry.body);
    }

    if (req.method === 'DELETE') {
      store.delete(key);
      res.writeHead(204);
      return res.end();
    }

    res.writeHead(405);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const adapter = createStorageAdapter({
    driver: 's3',
    s3: {
      bucket: 'supplysense-test',
      endpoint: `http://127.0.0.1:${port}`,
      region: 'us-east-1',
      accessKeyId: 'minioadmin',
      secretAccessKey: 'minioadmin123',
      presignExpiresSeconds: 300,
    },
  });

  try {
    assert.equal((await adapter.verifyConnection()).ok, true);

    const pdf = Buffer.from('%PDF-1.4\n% real sigv4 wire test\n%%EOF\n');
    const uploadTarget = await adapter.createUploadTarget({
      storageKey: 'org-wire/inv.pdf',
      mimeType: 'application/pdf',
    });
    assert.equal(uploadTarget.mode, 'presigned_s3');
    assert.match(uploadTarget.url, /X-Amz-Signature=/);

    // Direct presigned PUT (exactly like browser fetch)
    const putRes = await fetch(uploadTarget.url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdf,
    });
    assert.equal(putRes.status, 200);

    // Single-pass inspect verifies exact size, SHA-256, and PDF header
    const inspected = await adapter.inspectUploadedObject('org-wire/inv.pdf', { maxPeekBytes: 4 });
    assert.equal(inspected.exists, true);
    assert.equal(inspected.size, pdf.length);
    assert.equal(inspected.sha256, sha256Hex(pdf));
    assert.equal(inspected.headerBytes.toString('ascii'), '%PDF');

    // Presigned GET download
    const dl = await adapter.createPresignedDownloadUrl({
      storageKey: 'org-wire/inv.pdf',
      fileName: 'inv.pdf',
      mimeType: 'application/pdf',
    });
    const getRes = await fetch(dl.url);
    assert.equal(getRes.status, 200);
    assert.deepEqual(Buffer.from(await getRes.arrayBuffer()), pdf);

    // Delete & verify missing
    await adapter.deleteObject('org-wire/inv.pdf');
    assert.equal((await adapter.statObject('org-wire/inv.pdf', { includeHash: false })).exists, false);
  } finally {
    await adapter.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
