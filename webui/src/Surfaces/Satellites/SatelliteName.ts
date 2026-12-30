import { satelliteEntryAddress, type SatelliteEntry } from './SatelliteEntries.js'

/** What to call a client: the name it gave itself, else its address */
export function satelliteEntryName(entry: SatelliteEntry): string {
	return entry.connections.find((c) => c.clientInfo.name)?.clientInfo.name ?? satelliteEntryAddress(entry)
}

/** The client's application and version, or null if it hasn't said */
export function satelliteEntryApp(entry: SatelliteEntry): string | null {
	for (const { clientInfo } of entry.connections) {
		const { appName, appVersion } = clientInfo
		if (appName && appVersion) return `${appName} ${appVersion}`
		if (appName ?? appVersion) return appName ?? appVersion
	}
	return null
}
