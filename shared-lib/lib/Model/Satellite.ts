/** A surface a satellite client has added */
export interface SatelliteClientSurface {
	serial: string
	productName: string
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
}

export interface SatelliteStatus {
	/** The fingerprint of Companion's key, for clients to pin */
	serverFingerprint: string
	connections: SatelliteConnectionInfo[]
}
