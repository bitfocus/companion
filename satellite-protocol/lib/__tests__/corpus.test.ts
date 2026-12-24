import fs from 'node:fs'
import { describe, expect, test } from 'vitest'
import { formatSatelliteMessage, parseLineParameters, type SatelliteMessageArgs } from '../codec.js'
import {
	buildSatelliteNoisePrologue,
	chooseSatelliteEncryption,
	encodeSatelliteTcpFrame,
	formatSatelliteKeyFingerprint,
	normaliseSatelliteKeyFingerprint,
	parseSatelliteEncryptionOptions,
	parseSatelliteMaxMessageSize,
} from '../encryption.js'

interface Corpus {
	version: number
	parse: { name: string; line: string; expected: Record<string, string | true> }[]
	format: {
		name: string
		message: string
		status: 'OK' | 'ERROR' | null
		deviceId: string | null
		args: SatelliteMessageArgs
		expected: string
	}[]
	formatErrors: { name: string; deviceId: string | null; args: SatelliteMessageArgs }[]
	roundTrip: string[]
	encryption: {
		options: { name: string; caps: Record<string, string>; expected: string[] }[]
		choose: { name: string; options: string[]; supported: string[]; expected: string | null }[]
		maxMessageSize: { name: string; value: string | true; expected: number | null }[]
		prologue: { name: string; begin: string; caps: string; encryptStart: string; expected: string }[]
		tcpFrames: { name: string; message: string; expected: string }[]
		fingerprint: { name: string; publicKey: string; expected: string }[]
		normaliseFingerprint: { name: string; input: string; expected: string | null }[]
	}
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

const corpus: Corpus = JSON.parse(
	fs.readFileSync(new URL('../../assets/satellite-protocol-corpus.json', import.meta.url), 'utf8')
)

describe('satellite protocol corpus', () => {
	describe('parse', () => {
		test.each(corpus.parse.map((c) => [c.name, c] as const))('%s', (_name, c) => {
			expect({ ...parseLineParameters(c.line) }).toEqual(c.expected)
		})
	})

	describe('format', () => {
		test.each(corpus.format.map((c) => [c.name, c] as const))('%s', (_name, c) => {
			expect(formatSatelliteMessage(c.message, c.status, c.deviceId, c.args)).toBe(c.expected)
		})
	})

	describe('format errors', () => {
		test.each(corpus.formatErrors.map((c) => [c.name, c] as const))('%s', (_name, c) => {
			expect(() => formatSatelliteMessage('TEST', null, c.deviceId, c.args)).toThrow()
		})
	})

	describe('round trip', () => {
		test.each(corpus.roundTrip.map((v) => [JSON.stringify(v), v] as const))('%s', (_name, value) => {
			const line = formatSatelliteMessage('TEST', null, value || null, { VALUE: value })
			expect(line.endsWith('\n')).toBe(true)

			// Strip the command name and terminator, as a receiver does before parsing the parameters
			const body = line.slice('TEST '.length, -1)
			const params = parseLineParameters(body)
			expect(params.VALUE).toBe(value)
			if (value) expect(params.DEVICEID).toBe(value)
		})
	})

	describe('encryption', () => {
		const cases = corpus.encryption

		test.each(cases.options.map((c) => [c.name, c] as const))('options: %s', (_name, c) => {
			expect(parseSatelliteEncryptionOptions(c.caps)).toEqual(c.expected)
		})

		test.each(cases.choose.map((c) => [c.name, c] as const))('choose: %s', (_name, c) => {
			expect(chooseSatelliteEncryption(c.options, c.supported)).toBe(c.expected)
		})

		test.each(cases.maxMessageSize.map((c) => [c.name, c] as const))('max message size: %s', (_name, c) => {
			expect(parseSatelliteMaxMessageSize(c.value === 'absent' ? undefined : c.value)).toBe(c.expected)
		})

		test.each(cases.prologue.map((c) => [c.name, c] as const))('prologue: %s', (_name, c) => {
			expect(hex(buildSatelliteNoisePrologue(c.begin, c.caps, c.encryptStart))).toBe(c.expected)
		})

		test.each(cases.tcpFrames.map((c) => [c.name, c] as const))('tcp frame: %s', (_name, c) => {
			expect(hex(encodeSatelliteTcpFrame(Buffer.from(c.message, 'hex')))).toBe(c.expected)
		})

		test.each(cases.fingerprint.map((c) => [c.name, c] as const))('fingerprint: %s', async (_name, c) => {
			expect(await formatSatelliteKeyFingerprint(Buffer.from(c.publicKey, 'hex'))).toBe(c.expected)
		})

		test.each(cases.normaliseFingerprint.map((c) => [c.name, c] as const))('normalise fingerprint: %s', (_name, c) => {
			expect(normaliseSatelliteKeyFingerprint(c.input)).toBe(c.expected)
		})
	})
})
