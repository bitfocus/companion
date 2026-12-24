import fs from 'node:fs'
import { describe, expect, test } from 'vitest'
import { buildSatelliteNoiseVector, SATELLITE_NOISE_VECTOR_PATH } from './SatelliteNoiseVector.js'

describe('satellite noise vector', () => {
	test('the published vector matches the Noise implementation Companion uses', () => {
		// To regenerate after an intended change, write JSON.stringify(buildSatelliteNoiseVector(), null, '\t') to the file
		const published = JSON.parse(fs.readFileSync(SATELLITE_NOISE_VECTOR_PATH, 'utf8'))
		expect(published).toEqual(buildSatelliteNoiseVector())
	})
})
