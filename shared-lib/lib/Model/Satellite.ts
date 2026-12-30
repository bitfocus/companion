/** Whether the user has approved a satellite client */
export type SatelliteClientApproval = 'approved' | 'pending' | 'blocked'

/**
 * How a client is identified: by its key when encrypted, else only by its address, which anyone on the network can
 * claim
 */
export type SatelliteClientIdType = 'key' | 'address'

/** A surface a satellite client has added, or tried to add while waiting for approval */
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
	/** `key:<hex>` once the session is encrypted, or `address:<ip>` while it is plaintext. Null during the handshake */
	clientId: string | null
	/** The fingerprint of the client's key, once the session is encrypted */
	fingerprint: string | null
	/** Null when it doesn't need approving: during the handshake, or plaintext when approval isn't required */
	approval: SatelliteClientApproval | null
	surfaces: SatelliteClientSurface[]
	clientInfo: SatelliteClientInfo
	/** What it tried to add while waiting for approval, to help the user decide */
	attemptedSurfaces: SatelliteClientSurface[]
}

/** A client the user has approved or blocked, whether or not it is connected */
export interface SatelliteKnownClient {
	/** `key:<hex>` or `address:<ip>` */
	clientId: string
	type: SatelliteClientIdType
	/** The fingerprint of its key. Null when it is known by address */
	fingerprint: string | null
	state: 'approved' | 'blocked'
	firstSeen: number
	lastSeen: number
	lastAddress: string | null
}

export interface SatelliteStatus {
	/** The fingerprint of Companion's key, for clients to pin */
	serverFingerprint: string
	/** Whether new clients must be approved before they can add surfaces */
	approvalRequired: boolean
	connections: SatelliteConnectionInfo[]
	knownClients: SatelliteKnownClient[]
}

/** The outcome of pointing a discovered satellite app at this Companion */
export type SatelliteSetupResult =
	| {
			ok: true
			encrypted: boolean
			/** It connected without encryption, and must be approved by its address before it can add surfaces */
			awaitingApproval: boolean
	  }
	| {
			ok: false
			/** Whether a username and password, or another account, may get past it */
			credentialsNeeded: boolean
			message: string
	  }

export type SatelliteSetupStepState = 'pending' | 'active' | 'done' | 'failed'

/** A step of setting up a satellite app, as the user is shown it */
export interface SatelliteSetupStep {
	id: string
	label: string
	state: SatelliteSetupStepState
	/** Shown under the label: why it failed, or what it found */
	detail: { text: string; monospace: boolean } | null
	/** How long it took, once done or failed */
	durationMs: number | null
}

/** The progress of setting up a satellite app. The steps grow as setup learns what the satellite supports */
export interface SatelliteSetupProgress {
	/** Where the satellite is, and where it is told to connect, eg `192.168.1.50` and `192.168.1.10:16622` */
	satelliteAddress: string
	companionAddress: string
	steps: SatelliteSetupStep[]
	/** Set once setup has finished */
	result: SatelliteSetupResult | null
}
