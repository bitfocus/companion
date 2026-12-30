---
title: Surfaces
sidebar_position: 2
description: Configure Stream Decks and control surfaces.
slug: /config/surfaces
---

Surfaces in Companion map physical input devices such as keypads, knobs, and sliders to the button grid in Companion. Several of the most popular such surfaces are made by Elgato (the Stream Deck series) and XKeys. Integrations for controlling these surfaces are bundled with Companion. Starting with Companion 4.3 many other surfaces are supported through "independent" surface modules. See the [Surface Modules](../../7_surfaces/index.md) help page for details.

## Configured Surfaces

Configured surfaces define the mapping from Companion's [buttons](../program/buttons/index.md) to the physical keys and knobs on the physical surface as well as certain surface-specific attributes such as button brightness.

:::important

Before Companion can recognize a new surface you must ensure that the appropriate [**surface integration** module](../../7_surfaces/index.md) has been installed and enabled.

:::

:::warning[Elgato Devices]

If your Stream Deck is missing from this list, you might need to close the Elgato Stream Deck application and click the Rescan button.

:::

If any of your surfaces are not in the configured surfaces list, press the **Rescan USB** button. You can avoid needing to do this by enabling **Watch for new USB Devices** in the settings panel on the right.

:::note[Linux USB permissions]

On Linux, USB surfaces need some udev rules installed before Companion can use them, and these rules
depend on which surface modules you have enabled. When the rules need updating, Companion shows an
alert on the Surfaces page. On a desktop install it can apply the rules for you; on a headless install
the [install script](../../1_getting-started/companion-pi/manual-install.md) sets them up. See the
`README` included with the Linux download for the manual steps.

:::

![Surfaces](images/surfaces.png 'Surfaces')

Here you can see all your current surfaces, both local and connected over Satellite, as well as any available emulators.

## Enabling and Disabling Surfaces

Each surface has an enable/disable toggle in the surface settings. Disabling a surface stops Companion from using it, but keeps its configuration intact. This is useful when running Companion alongside other software (such as the Elgato Stream Deck app) — you can reserve specific devices for Companion and leave others to be managed by the other application.

:::tip

This toggle doesn't apply to surfaces connected over Satellite

:::

## Surface Settings

Click on any Surface in the table to open the settings for that surface.

The exact list of settings will vary based on surface type, but the common set of options is:

- **Surface Name**: Set a name for this surface. This is used anywhere this surface is referenced in the UI.
- **Surface Group**: Assign this surface to a [Surface Group](#surface-groups).
- **Use Last Page At Startup**: Whether the surface should remember the last page it was on at startup, or use the Startup Page setting instead.
- **Startup Page**: If 'Use Last Page At Startup' is not enabled, the page the Surface will show at startup.
- **Horizontal Offset in grid**: If the device is smaller than your button grid, you can adjust the position of the surface within the grid
- **Vertical Offset in grid**: If the device is smaller than your button grid, you can adjust the position of the surface within the grid
- **Surface Rotation**: Sometimes it can be useful to mount the surface in a different orientation than the manufacturer intended. You can compensate for that here.
- **Brightness**: The brightness of the buttons.
- **Button rotation**: If you've physically rotated your Surface, use this to match the button orientation.
- **Never pin code lock**: Exclude this device from pin-code locking.

### Page Permissions

Starting with v4.2, individual surfaces or surface-groups provide the option to restrict which pages a device -- or devices in a group -- may access. For example:

![Restrict Pages Setting](images/restrict_pages.png 'Restrict Pages Setting')

This allows you to distribute a single site configuration but with access to particular pages defined by a person's role. Each device or group can then be limited to just one or a few pages relevant to their role.

:::tip
Next/Previous page-change actions -- including the standard page buttons, custom actions, and swiping (for surfaces that support it) -- will follow the order selected here. If you want to change the order, simply delete items from the list and re-select them in the order you prefer.
:::

## Surface Groups

Surface groups allow for linking multiple surfaces to always be on the same page.  
This is convenient for setups such as having two Stream Deck XLs side by side, which want to be treated as a single 16x4 device.

To do this, use the **+ Add Group** button to create a new surface group. Then for each surface you want to add to the group, open its settings and change the surface group dropdown to the newly created group.

Elsewhere in Companion, the actions which can change the page of a surface will no longer see the individual surfaces, and can instead pick the group. Any existing actions referencing a surface will perform on the group that surface belongs to.

Another use case for this is to provide a stable id for a surface.  
This helps setups where you need to be able to swap out a Stream Deck quickly, and also need actions to reference specific Stream Decks.  
You can create your groups and program the system ahead of time, then later add or remove surfaces to the groups without needing to update any buttons.

## Remote Surfaces

It is possible to connect some surfaces over the network to Companion. This could be with [Companion Satellite](https://l.companion.free/q/YH8dZkH1Q), or something like a [Stream Deck Network Dock](https://www.elgato.com/uk/en/p/network-dock-stream-deck)

For some of these, Companion needs to connect to the surface which can be setup in this page.

![Remote Surfaces](images/surfaces-remote.png 'Remote Surfaces')

On the left is the connections that have been setup, and on the right is discovered surfaces on your network that you can setup.

**Setup** on a discovered Companion Satellite points it at the Companion address you choose, and waits for it to
connect. When the Satellite supports encryption, it is also approved, and told to only accept this Companion's
[fingerprint](../system/settings.md#satellite) at that address. It then refuses to connect if something else answers
at that address, or if the connection isn't encrypted. If Companion requires encryption, the Satellite is set to require it too. If the
Satellite's api needs logging in to, Setup asks for the username and password of an admin account on it. They are only
used for that setup, and are not stored.

A discovered Companion Satellite which is already connected to this Companion shows **Connected** instead of **Setup**,
which opens it on the [Satellites](#satellites) tab. Only a Satellite which encrypts its connection can be recognised.

## Satellites

The **Satellites** tab lists the [satellite](../../5_remote-control/satellite.md) clients, such as Companion Satellite,
which are connected to Companion, and those which have been approved or blocked. Each is listed by the name it was given
in the client, or by its address if it has none, and shows whether its connection is encrypted and whether it is
approved. Select one to see its fingerprint, which application and version it is, and its surfaces, and to block it.

When **Require approval** is turned on in [Settings](../system/settings.md#satellite), a new client must be approved
here before it can add any surfaces. The number of clients waiting is shown on the Surfaces page's tabs. See
[Approval](../../5_remote-control/satellite.md#approval).
