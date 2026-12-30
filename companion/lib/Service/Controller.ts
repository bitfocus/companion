import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { UserConfigKeyChange } from '@companion-app/shared/Model/UserConfigModel.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import type { ImageResult } from '../Graphics/ImageResult.js'
import type { InstanceController } from '../Instance/Controller.js'
import type { IPageStore } from '../Page/Store.js'
import type { AppInfo, Registry } from '../Registry.js'
import type { SurfaceController } from '../Surface/Controller.js'
import type { UIExpress } from '../UI/Express.js'
import type { UIHandler } from '../UI/Handler.js'
import { ServiceArtnet } from './Artnet.js'
import { ServiceBonjourDiscovery } from './BonjourDiscovery.js'
import { ServiceEmberPlus } from './EmberPlus.js'
import { ServiceHttpApi } from './HttpApi.js'
import { ServiceHttps } from './Https.js'
import { ServiceMdnsAdvertise } from './MdnsAdvertise.js'
import { ServiceOscListener } from './OscListener.js'
import type { ServiceOscSender } from './OscSender.js'
import { RestApiService } from './RestApi/RestApiService.js'
import { ServiceRosstalk } from './Rosstalk.js'
import { ServiceSatelliteApi } from './Satellite/SatelliteApi.js'
import { SatelliteTrustStore } from './Satellite/SatelliteTrustStore.js'
import { ServiceSatelliteTcp } from './SatelliteTcp.js'
import { ServiceSatelliteWebsocket } from './SatelliteWebsocket.js'
import type { ServiceApi } from './ServiceApi.js'
import { ServiceTcp } from './Tcp.js'
import { ServiceUdp } from './Udp.js'

/**
 * Class that manages all of the services.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 2.3.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ServiceController {
	readonly httpApi: ServiceHttpApi
	readonly restApi: RestApiService
	readonly https: ServiceHttps
	readonly oscSender: ServiceOscSender
	readonly oscListener: ServiceOscListener
	readonly tcp: ServiceTcp
	readonly udp: ServiceUdp
	readonly emberplus: ServiceEmberPlus
	readonly artnet: ServiceArtnet
	readonly rosstalk: ServiceRosstalk
	readonly satelliteApi: ServiceSatelliteApi
	readonly satelliteTcp: ServiceSatelliteTcp
	readonly satelliteWebsocket: ServiceSatelliteWebsocket
	readonly bonjourDiscovery: ServiceBonjourDiscovery
	readonly mdnsAdvertise: ServiceMdnsAdvertise

	constructor(
		appInfo: AppInfo,
		serviceApi: ServiceApi,
		userconfig: DataUserConfig,
		oscSender: ServiceOscSender,
		surfaceController: SurfaceController,
		pageStore: IPageStore,
		instanceController: InstanceController,
		io: UIHandler,
		express: UIExpress,
		registry: Registry
	) {
		this.httpApi = new ServiceHttpApi(serviceApi, userconfig, express)
		this.restApi = new RestApiService(registry, userconfig, express, serviceApi.appInfo)
		this.https = new ServiceHttps(userconfig, express, io)
		this.oscSender = oscSender
		this.oscListener = new ServiceOscListener(serviceApi, userconfig)
		this.tcp = new ServiceTcp(serviceApi, userconfig)
		this.udp = new ServiceUdp(serviceApi, userconfig)
		this.emberplus = new ServiceEmberPlus(serviceApi, userconfig, pageStore)
		this.artnet = new ServiceArtnet(serviceApi, userconfig)
		this.rosstalk = new ServiceRosstalk(serviceApi, userconfig)
		const satelliteTrust = new SatelliteTrustStore(registry.db)
		this.satelliteApi = new ServiceSatelliteApi(serviceApi, surfaceController, userconfig, satelliteTrust)
		this.satelliteTcp = new ServiceSatelliteTcp(this.satelliteApi, userconfig)
		this.satelliteWebsocket = new ServiceSatelliteWebsocket(this.satelliteApi, userconfig)
		this.bonjourDiscovery = new ServiceBonjourDiscovery(userconfig, instanceController, registry.link)
		this.mdnsAdvertise = new ServiceMdnsAdvertise(userconfig, appInfo, registry.link, satelliteTrust)
	}

	/**
	 * Stop all the services and close their sockets. Used during application shutdown.
	 */
	close(): void {
		this.artnet.stop()
		this.bonjourDiscovery.stop()
		this.emberplus.stop()
		this.https.stop()
		this.mdnsAdvertise.stop()
		this.oscListener.stop()
		this.oscSender.stop()
		this.rosstalk.stop()
		this.satelliteTcp.stop()
		this.satelliteWebsocket.stop()
		this.tcp.stop()
		this.udp.stop()
	}

	onButtonDrawn(location: ControlLocation, render: ImageResult): void {
		this.tcp.onButtonDrawn(location, render)
		this.emberplus.onButtonDrawn(location, render)
		this.satelliteApi.onButtonDrawn(location, render)
	}

	/**
	 * Update a key/value pair from the user config
	 * @param key - the key that changed
	 * @param value - the new value
	 */
	updateUserConfig(change: UserConfigKeyChange): void {
		this.artnet.updateUserConfig(change)
		this.bonjourDiscovery.updateUserConfig(change)
		this.emberplus.updateUserConfig(change)
		this.https.updateUserConfig(change)
		this.mdnsAdvertise.updateUserConfig(change)
		this.oscListener.updateUserConfig(change)
		this.oscSender.updateUserConfig(change)
		this.rosstalk.updateUserConfig(change)
		this.satelliteApi.updateUserConfig(change)
		this.satelliteTcp.updateUserConfig(change)
		this.satelliteWebsocket.updateUserConfig(change)
		this.tcp.updateUserConfig(change)
		this.udp.updateUserConfig(change)
	}
}
