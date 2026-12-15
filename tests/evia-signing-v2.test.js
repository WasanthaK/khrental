import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRentalAgreementSignatories } from '../src/utils/rentalAgreementSignatories.js';
import {
  buildV2CreateRequestPayload,
  buildV2SignatoryPayload,
  buildV2StampPayloads,
  createAndSendV2SignatureRequest
} from '../src/services/eviaV2SigningService.js';

test('V2 request payload uses the uploaded document and global webhook model', () => {
  const payload = buildV2CreateRequestPayload({
    documentToken: 'doc-token',
    title: 'Rental Agreement - A1',
    message: 'Please sign',
    callbackUrl: 'https://example.com/api/evia/webhook?callback_token=abc',
    callbackTypes: [0],
    completedDocumentsAttached: true
  });

  assert.deepEqual(payload.Documents, ['doc-token']);
  assert.equal(payload.Title, 'Rental Agreement - A1');
  assert.equal(payload.Message, 'Please sign');
  assert.equal(payload.CallbackUrl, 'https://example.com/api/evia/webhook?callback_token=abc');
  assert.deepEqual(payload.CallbackTypes, [0]);
  assert.equal(payload.CompletedDocumentsAttached, true);
  assert.equal(payload.AuditDetails.AuthorType, 1);
  assert.deepEqual(payload.Connections, []);
});

test('V2 signatory and required signature AutoStamp preserve the KH Rentals anchor', () => {
  const landlord = { name: 'Property Owner', email: 'owner@example.com', textMarker: 'For Landlord:' };
  const signatory = buildV2SignatoryPayload(landlord, 0);
  const stamps = buildV2StampPayloads(landlord, 0);

  assert.equal(signatory.Email, 'owner@example.com');
  assert.equal(signatory.Name, 'Property Owner');
  assert.equal(signatory.Order, 1);
  assert.equal(signatory.SignatoryType, 1);
  assert.equal(signatory.OTP.IsRequired, false);
  assert.deepEqual(stamps, [
    { Identifier: 'For Landlord:', Type: 'signature' }
  ]);
});

test('V2 send follows create -> signatories -> stamps -> send sequence with the reviewed text for each signer', async () => {
  const calls = [];
  let signerCounter = 0;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });

    if (url.endsWith('/requests?type=0')) {
      return new Response(JSON.stringify({ requestId: 'request-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.endsWith('/signatories')) {
      signerCounter += 1;
      return new Response(JSON.stringify({ requestId: 'request-123', signatoryId: `signer-${signerCounter}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.endsWith('/stamps')) {
      return signerCounter === 1
        ? Response.json({ requestId: 'request-123', stampsCount: 1 })
        : Response.json({ RequestId: 'REQUEST-123', StampsCount: 1 });
    }

    if (url.endsWith('/send')) {
      return new Response(JSON.stringify({ requestId: 'request-123', embeddedSigningUrl: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await createAndSendV2SignatureRequest({
    documentToken: 'doc-token',
    title: 'Rental Agreement',
    message: 'Please sign',
    signatories: prepareRentalAgreementSignatories([
      { name: 'Property Owner', email: 'owner@example.com', identifier: 'landlord', textMarker: '  Lessor [A]: ' },
      { name: 'Tenant', email: 'tenant@example.com', identifier: 'tenant', textMarker: 'Lessee (B):' }
    ]).submitted,
    callbackUrl: 'https://example.com/api/evia/webhook?callback_token=abc',
    callbackTypes: [0],
    completedDocumentsAttached: true,
    accessToken: 'access-token',
    fetchImpl
  });

  assert.equal(result.success, true);
  assert.equal(result.requestId, 'request-123');
  assert.equal(calls.length, 6);
  assert.match(calls[0].url, /\/api\/v2\/requests\?type=0$/);
  assert.match(calls.at(-1).url, /\/api\/v2\/requests\/request-123\/send$/);
  assert.equal(calls.at(-1).init.method, 'POST');

  const createBody = JSON.parse(calls[0].init.body);
  assert.deepEqual(createBody.Documents, ['doc-token']);
  assert.equal(createBody.CallbackUrl, 'https://example.com/api/evia/webhook?callback_token=abc');
  assert.deepEqual(createBody.CallbackTypes, [0]);
  assert.equal(createBody.CompletedDocumentsAttached, true);

  const firstSignerBody = JSON.parse(calls[1].init.body);
  assert.equal(firstSignerBody.SignatoryType, 1);
  const firstSignatureStamp = JSON.parse(calls[2].init.body);
  assert.deepEqual(firstSignatureStamp, { Identifier: '  Lessor [A]: ', Type: 'signature' });

  const secondSignerBody = JSON.parse(calls[3].init.body);
  assert.equal(secondSignerBody.Email, 'tenant@example.com');
  const secondSignatureStamp = JSON.parse(calls[4].init.body);
  assert.deepEqual(secondSignatureStamp, { Identifier: 'Lessee (B):', Type: 'signature' });
});

for (const [name, failStamp, expectedMessage = /could not confirm/] of [
  ['zero fields added', () => Response.json({ requestId: 'request-456', stampsCount: 0 }), /Evia reported zero fields added/],
  ['a bare success flag', () => Response.json({ success: true })],
  ['a missing count', () => Response.json({ requestId: 'request-456' })],
  ['an unexpected count', () => Response.json({ requestId: 'request-456', stampsCount: 2 })],
  ['a count for another request', () => Response.json({ requestId: 'request-other', stampsCount: 1 })],
  ['a zero count for another request', () => Response.json({ requestId: 'request-other', stampsCount: 0 })],
  ['a missing request reference', () => Response.json({ stampsCount: 1 })],
  ['an empty successful response', () => new Response(null, { status: 204 })],
  ['an invalid stamp', () => Response.json({ error: 'Invalid stamp identifier' }, { status: 400 })],
  ['a gateway timeout', () => new Response('Gateway Timeout', { status: 504 })],
  ['a response hidden by CORS', () => { throw new TypeError('Failed to fetch'); }]
]) {
  test(`V2 preserves the existing request reference and stops before send after ${name}`, async () => {
    const calls = [];
    const fetchImpl = async url => {
      calls.push(url);
      if (url.endsWith('/requests?type=0')) {return Response.json({ requestId: 'request-456' });}
      if (url.endsWith('/signatories')) {return Response.json({ signatoryId: 'signer-1' });}
      if (url.endsWith('/stamps')) {return failStamp();}
      throw new Error('Unexpected provider call');
    };

    await assert.rejects(createAndSendV2SignatureRequest({
      documentToken: 'doc-token',
      signatories: [{ name: 'Owner', email: 'owner@example.com', textMarker: 'For Landlord:' }],
      accessToken: 'access-token',
      fetchImpl
    }), error => {
      assert.match(error.message, /(?:signature field|signer) 1/);
      assert.match(error.message, /check Evia request request-456 before trying again/);
      assert.match(error.message, expectedMessage);
      return true;
    });

    assert.equal(calls.length, 3);
    assert.equal(calls.some(url => url.endsWith('/send')), false);
  });
}

test('one confirmed landlord field cannot authorize sending with an unconfirmed tenant field', async () => {
  const stamps = [];
  let nextSigner = 0;
  let sent = false;
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/requests?type=0')) {return Response.json({ requestId: 'request-pair' });}
    if (url.endsWith('/signatories')) {return Response.json({ signatoryId: `signer-${++nextSigner}` });}
    if (url.endsWith('/stamps')) {
      stamps.push(JSON.parse(init.body).Identifier);
      return Response.json({ requestId: 'request-pair', stampsCount: stamps.length === 1 ? 1 : 0 });
    }
    if (url.endsWith('/send')) {sent = true;}
    throw new Error('Unexpected provider call');
  };
  await assert.rejects(createAndSendV2SignatureRequest({
    documentToken: 'doc-token',
    signatories: [{ email: 'owner@example.com' }, { email: 'tenant@example.com' }],
    accessToken: 'access-token',
    fetchImpl
  }), /zero fields added for signer 2.*request-pair/);
  assert.deepEqual(stamps, ['For Landlord:', 'For Tenant:']);
  assert.equal(sent, false);
});
