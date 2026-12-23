/** What the presets are being chosen from: a connection, or another installation (as remote buttons) */
export type PresetsSource = { kind: 'connection'; connectionId: string } | { kind: 'installation'; peerId: string }
