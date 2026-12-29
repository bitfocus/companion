import type { SatelliteConnectionInfo } from '@companion-app/shared/Model/Satellite.js'

/** What to call a connection: the name the client gave itself, else its address */
export function satelliteConnectionName(connection: SatelliteConnectionInfo): string {
	return connection.clientInfo.name ?? connection.remoteAddress ?? 'Unknown address'
}

/** The client's application and version, or null if it hasn't said */
export function satelliteConnectionApp(connection: SatelliteConnectionInfo): string | null {
	const { appName, appVersion } = connection.clientInfo
	if (appName && appVersion) return `${appName} ${appVersion}`
	return appName ?? appVersion
}
