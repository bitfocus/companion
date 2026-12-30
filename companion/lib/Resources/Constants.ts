export const LEGACY_MAX_BUTTONS = 32
export const LEGACY_BUTTONS_PER_ROW = 8
export const LEGACY_BUTTONS_PER_COLUMN = 4

export const LEGACY_PAGE_COUNT = 99

export const DISABLE_IPv6 = !!process.env.DISABLE_IPV6
/** Neither look for nor announce anything over mDNS, so that a test can't see or be seen by the devices on the network */
export const DISABLE_MDNS = !!process.env.DISABLE_MDNS
export const GLOBAL_BIND_ADDRESS = DISABLE_IPv6 ? '0.0.0.0' : '::'
