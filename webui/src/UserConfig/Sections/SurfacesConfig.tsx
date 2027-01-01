import { observer } from 'mobx-react-lite'
import { useUsbAvailable } from '~/Hooks/useUsbAvailable'
import type { UserConfigProps } from '../Components/Common.js'
import { UserConfigHeadingRow } from '../Components/UserConfigHeadingRow.js'
import { UserConfigSwitchRow } from '../Components/UserConfigSwitchRow.js'

export const SurfacesConfig = observer(function SurfacesConfig(props: UserConfigProps) {
	const usbAvailable = useUsbAvailable()

	return (
		<>
			<UserConfigHeadingRow label="Surfaces" />

			<UserConfigSwitchRow
				userConfig={props}
				label="Watch for new USB Devices"
				field="usb_hotplug"
				title="Automatically scan for new devices when they are plugged in."
				disabledReason={usbAvailable ? undefined : 'USB is not available on this machine'}
			/>

			<UserConfigSwitchRow
				userConfig={props}
				label="Auto-enable newly discovered surfaces"
				field="auto_enable_discovered_surfaces"
			/>

			<UserConfigSwitchRow
				userConfig={props}
				label="Enable Web Buttons"
				field="web_buttons_enabled"
				title="Allow the Web Buttons page to show and press every button. Turn off if it isn't used, so it can't be pressed by accident."
			/>
		</>
	)
})
