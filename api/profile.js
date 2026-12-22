import { get, put, del, BlobNotFoundError } from '@vercel/blob'
import { validateProfile, MAX_PROFILE_BYTES } from '../src/profile.js'

const BLOB_PATH = 'bambu-profile.json'
const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: HEADERS })
}

function configured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID)
}

export async function GET() {
  if (!configured()) return json({ profile: null, shared: false })
  try {
    const result = await get(BLOB_PATH, { access: 'private' })
    if (!result || result.statusCode !== 200 || !result.stream) {
      return json({ profile: null, shared: true })
    }
    const text = await new Response(result.stream).text()
    const profile = validateProfile(JSON.parse(text))
    return json({ profile, shared: true })
  } catch (err) {
    if (err instanceof BlobNotFoundError || err?.name === 'BlobNotFoundError') {
      return json({ profile: null, shared: true })
    }
    console.error('Failed to read shared print profile:', err)
    return json({ error: 'Could not load shared print profile.' }, 500)
  }
}

export async function PUT(request) {
  if (!configured()) return json({ error: 'Shared profile storage is not configured.' }, 503)
  let rawText
  try {
    rawText = await request.text()
  } catch {
    return json({ error: 'Could not read request body.' }, 400)
  }
  if (Buffer.byteLength(rawText, 'utf8') > MAX_PROFILE_BYTES + 4096) {
    return json({ error: 'Print profile exceeds the 512 KB limit.' }, 413)
  }
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400)
  }
  let profile
  try {
    profile = validateProfile(parsed)
  } catch (err) {
    return json({ error: err.message || 'Invalid print profile.' }, 400)
  }
  try {
    await put(BLOB_PATH, JSON.stringify(profile), {
      access: 'private',
      contentType: 'application/json',
      allowOverwrite: true,
      addRandomSuffix: false,
    })
    return json({ profile, shared: true })
  } catch (err) {
    console.error('Failed to save shared print profile:', err)
    return json({ error: 'Could not save shared print profile.' }, 500)
  }
}

export async function DELETE() {
  if (!configured()) return json({ error: 'Shared profile storage is not configured.' }, 503)
  try {
    await del(BLOB_PATH)
    return json({ profile: null, shared: true })
  } catch (err) {
    console.error('Failed to clear shared print profile:', err)
    return json({ error: 'Could not remove shared print profile.' }, 500)
  }
}
