/** A surface a satellite client has added */
export interface SatelliteClientSurface {
	/** The DEVICEID the client gave it. Unique within the client, where the serial may not be */
	deviceId: string
	serial: string
	productName: string
}

/** What the client has said about itself, with CLIENT-INFO */
export interface SatelliteClientInfo {
	/** The name of this installation of the client */
	name: string | null
	appName: string | null
	appVersion: string | null
}

/** A connection from a satellite client */
export interface SatelliteConnectionInfo {
	/** Unique to this connection */
	id: string
	transport: 'tcp' | 'websocket'
	remoteAddress: string | null
	connectedAt: number
	encryption: 'plaintext' | 'handshake' | 'encrypted'
	/** The fingerprint of the client's key, once the session is encrypted */
	fingerprint: string | null
	surfaces: SatelliteClientSurface[]
	clientInfo: SatelliteClientInfo
}

export interface SatelliteStatus {
	/** The fingerprint of Companion's key, for clients to pin */
	serverFingerprint: string
	connections: SatelliteConnectionInfo[]
}
