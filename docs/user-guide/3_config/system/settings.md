---
title: Settings
sidebar_position: 2
description: Configure overall settings, protocols, and security.
slug: /config/settings
---

In the Settings tab, you can configure Companion settings. Settings are applied as soon as you change them; there
is no save button. Most settings have a reset button next to them to put them back to their default value.

The **Configuration Wizard** in the Settings menu walks you through the most important settings again, in the same
way as when Companion was first installed.

## General

### Appearance

Choose a **Light** or **Dark** color mode for the web interface, or **System** to follow your device's light or dark setting (the default). The choice is saved in each browser, so different stations can use different modes. You can also switch it from the color mode button in the top bar, or by searching "color mode" in the command palette.

The button grid, button previews, the emulator and the web buttons page stay dark in both modes, to match the hardware.

### Installation Settings

- **Installation Name**  
  The name of this installation of Companion. This is shown in the header of the web interface and in the browser
  title, and is used when announcing Companion on the network and to surfaces. This can be useful in networks
  containing multiple Companion control devices to differentiate between them in different browser tabs.  
  If the name has been set with the `COMPANION_INSTALL_NAME` environment variable (see
  [Server configuration](../../1_getting-started/server-configuration.md#advanced)), it can't be changed
  here.

  ![Installation Name](images/install-name.png 'Installation Name')

- **Announce Companion on the network (mDNS/Bonjour)**  
  Lets other software and devices, such as Companion Satellite, discover this Companion automatically.

- **Default Export File Name**  
  The file name to suggest when exporting. This can include variables, such as the date.

- **Default Export Format**  
  The file format to select by default when exporting a full configuration, a page or triggers:
  **Compressed (Default)**, **JSON (Standard)** or **YAML (More human readable)**. You can still pick a different
  format each time you export. See [Import / Export](./import-export.md).

- **Timezone for time variables and triggers**  
  The timezone used for the time and date [internal variables](../program/variables.md#connection-variables), the date
  [expression functions](../../4_expressions/functions.md), and time based trigger events. By default this follows
  the timezone of the computer Companion is running on.

### Data Collection

- **Enable detailed usage statistics**  
  Share anonymous information about how Companion is used, to help the Companion team decide what to work on.
  Click **View data being collected** to see exactly what is shared.

## Buttons

- **Flip counting direction on page up/down buttons**  
  When unchecked, pressing the **Page Up** button will increase to the next page (from page 2 to page 3). When
  checked, it will decrease to the previous page (from page 2 to page 1).

- **Show + and - instead of arrows on page up/down buttons**  
  Changes the page buttons from the standard arrows symbols to + and - symbols instead.

- **Default decoration to show on each button. This can be overridden per-button**  
  What to draw around each button: **Top bar** shows the yellow bar with the button location at the top of each
  button, **Border (when pressed)** draws a border around a button while it is pressed instead, and **None**
  draws neither. Each button can choose differently, see
  [The canvas & button indicators](../program/buttons/creating/button-styling/canvas.md).

- **Show the status icons on each button. This can be overridden per-button**  
  Whether to show the small icons which indicate when a button's connections have a problem, or its actions are
  running.

### Button Grid

- **Grid Size**  
  The number of rows and columns in the button grid. Click **Configure Grid Size** to change it. The grid can grow
  in all 4 directions, so you can add rows above or columns to the left of the existing ones.

- **Prompt to expand grid when attaching new surface**  
  When a surface which is larger than the grid is connected, offer to make the grid bigger to fit it.

## Surfaces

These settings affect all surfaces. Individual surface integrations are configured via [Surface Integrations](../../7_surfaces/index.md).
More details on supported surfaces are available in the chapter on [Surfaces](../../7_surfaces/index.md).

- **Watch for new USB Devices**  
  Companion can watch for newly connected USB Surfaces if this is enabled.
  If disabled, you will have to trigger a refresh yourself for Companion to use newly connected Stream Decks.

- **Auto-enable newly discovered surfaces**  
  Whether Companion should start using a surface as soon as it is found. Turn this off if you run other software
  which uses some of your surfaces, so that you can choose which ones Companion uses.

- **Enable Web Buttons**  
  Whether the [Web buttons](../../6_interactive-buttons/web-buttons.md) page can show and press your buttons. It can
  press every button in your config, so turn this off if you don't use it, to stop anyone who opens it pressing a button
  by accident.

Discovering network surfaces and the Elgato Stream Deck software plugin are now handled by surface integrations,
instead of settings here.

### PIN lockout

These settings are also on the **Surfaces** page.

- **Enable PIN Lockout**  
  Allows surfaces to be locked out after a timeout and require a PIN to unlock.

- **Link Lockouts**  
  Locks out all surfaces when one is locked out.

- **PIN Unlock Code**  
  The PIN that needs to be entered to unlock the surface.

- **PIN Lockout Timeout (seconds, 0 to turn off)**  
  The number of seconds of inactivity before a surface locks. Enter `0` if you don't want it to lock out due to inactivity (instead, add an action to a button to trigger a lockout on demand).

## Protocols

The Protocols page lists each network endpoint for controlling Companion remotely, with a switch to turn it on or off. Select a protocol to open its settings, such as the port it listens on, and use the help button there to find its API reference. There is more detail in the [Remote control](../../5_remote-control/http-remote-control.md) section of this guide. **Companion Link** is listed there too: it is how other Companion installations connect to this one (see [Link](../connect/link.md)).

Several of the older protocols have a **Deprecated ... API** switch in their settings. This enables the
older commands of that protocol, which will be removed in a future release. Only turn these on if you have
something which still needs them.

### Satellite

- **Satellite TCP Listen Port** and **Satellite Websocket Listen Port**  
  The ports Companion listens for [satellite](../../5_remote-control/satellite.md) clients on.

- **Require encryption**  
  Refuses satellite clients which don't encrypt their connection.

- **Require approval**  
  New satellite clients must be approved on the [Satellites](../connect/surfaces.md#satellites) tab of the Surfaces
  page before they can add surfaces. A client which doesn't encrypt its connection is approved by its address, so if
  that address is later given to another device, such as by DHCP, that device is approved too. See
  [Approval](../../5_remote-control/satellite.md#approval).

- **Fingerprint**  
  The fingerprint encrypted satellite clients show when they first connect, to check they have found this Companion.
  The button beside it regenerates Companion's key: encrypted clients are disconnected, and any which remember the old
  fingerprint refuse to connect until they are reset to trust the new one.

- **Enable Button Subscriptions API**  
  Allows satellite clients to subscribe to any button in Companion, rather than only showing the pages of a
  surface. This is needed for some integrations to work fully, such as the Elgato Stream Deck plugin, but it lets
  those clients bypass the PIN lockout and page system.

### TCP

_If enabled, Companion will listen for TCP messages, allowing for external devices to control Companion._

- **TCP Listener**  
  Check to allow Companion to be controlled over TCP.

- **TCP Listen Port**  
  The port to listens to commands on.

### UDP

_If enabled, Companion will listen for UDP messages, allowing for external devices to control Companion._

- **UDP Listener**  
  Check to allow Companion to be controlled over UDP.

- **UDP Listen Port**  
  The port to listens to commands on.

### HTTP

- **HTTP API**  
  Check to allow Companion to be controlled with the [HTTP remote control](../../5_remote-control/http-remote-control.md)
  commands.

### REST API

_A versioned API for configuring Companion from scripts and other software. It is disabled by
default._

- **REST API**  
  Check to enable the [REST API](../../5_remote-control/rest-api/index.md).

When enabled, a table of **API keys** is shown. Every request to the REST API must include one of these keys.

- Click **+** to create a key. Give it a **Name** and choose its **Scopes**, which control what the key is allowed
  to do. See [Authentication](../../5_remote-control/rest-api/authentication.md) for what each scope allows.
- The key is shown once, when it is created. Copy it straight away, as it can't be shown again.
- Use the pencil to rename a key or change its scopes, and the bin to revoke it. A revoked key stops working
  immediately.

![REST API settings](images/settings-rest-api.png 'REST API settings')

### Prometheus Metrics

_Disabled by default._

- **Prometheus metrics endpoint**  
  Check to enable a [Prometheus](https://prometheus.io/) compatible metrics endpoint, for monitoring Companion.
  See [Monitoring with Prometheus](../../5_remote-control/prometheus-metrics.md).

- **Scrape token**  
  The token Prometheus must use to read the metrics. One is generated when the endpoint is enabled. Use the button
  next to it to generate a new one, which stops the old one from working.

![Prometheus settings](images/settings-prometheus.png 'Prometheus settings')

### OSC

_If enabled, Companion will listen for OSC messages, allowing for external devices to control Companion._

- **OSC Listener**  
  Check to allow Companion to be controlled over OSC.

- **OSC Listen Port**  
  The port to listens to commands on.

### RossTalk

_If enabled, Companion will listen for RossTalk messages, allowing for external devices to control Companion._

- **RossTalk Listener**  
  Check to allow Companion to be controlled over RossTalk. Companion listens on port 7788.

### Ember+

_If enabled, Companion will provide an Ember+ tree, allowing for external devices to control Companion._

- **Ember+ Provider**  
  Check to allow Companion to be controlled over Ember+. Companion listens on port 9092.

### Artnet II Listener

_If enabled, Companion will listen for Artnet messages, allowing for external devices to control Companion. Fixture files for Avolites, GrandMA2 and Vista consoles can be downloaded from the Artnet settings._

- **Artnet Listener**  
  Check to allow Companion to be controlled over Artnet.

- **Artnet Universe (first is 0)**  
  The Artnet universe Companion will listen on.

- **Artnet Channel**  
  The starting channel on the universe Companion listens to.

## Backups

Use a separate backup rule for each schedule and destination. Companion can save backups to a local directory or send exports to an HTTP or HTTPS server.

Companion has four different types of backups: Raw Database, Compressed, JSON, and YAML. Raw Database backups are the most complete yet can't be restored using Companion's UI. Compressed, JSON, and YAML backup types can be restored using Companion's UI (see the Restoring section below).

Compressed backups are recommended for most users.

### Setting Up Backups

1. Click on **Add Backup Rule** to create a new backup entry
2. Fill out the right pane:
   - Rule Name - The name of your backup schedule.
   - Cron Schedule - Use cron syntax to indicate your backup schedule. You can use [crontab guru](https://crontab.guru/) to help you generate the correct syntax.
   - Backup Type - Select a backup type. Compressed backups are recommended for most users.
   - Storage Type - Choose **Local** or **HTTP/HTTPS**. Raw Database backups require local storage.
   - Backup Path - For local backups, enter a directory or leave this blank to use Companion's default location.
   - Backup URL - For HTTP/HTTPS, enter the full upload endpoint. Use HTTPS to protect sensitive configuration data. Anyone with access to the settings can see the URL.
   - Backup Name Pattern - Using Companion variables, fill out the name of each backup.
   - Retention Count - Set how many entries to keep in this rule's history. Companion deletes older local files. The server manages retention for uploaded files.
3. Click **Run Now** to test your backup rule.

### Receiving HTTP backups

Companion sends a `POST` request with the export file as the entire request body. The `Content-Disposition` header includes the generated `.companionconfig` filename. The `Content-Type` is `application/gzip` for Compressed, `application/json` for JSON, or `application/yaml` for YAML.

The endpoint must accept streamed uploads and return a 2xx status within 30 seconds. Companion does not follow redirects. Check **Previous Backups** for successful uploads.

### Restoring

Compressed, JSON, and YAML backups can be restored using the [Import/Export](import-export.md) page. Click Import Configuration and select the backup file.

Raw database backups _cannot_ be imported using Companion's UI.

In **Edit Backup Rule**, use **Previous Backups** to delete local files or remove upload records. To restore an uploaded backup, download the file from your server first.

## Advanced

The Advanced page lists the admin password, the HTTPS web server and experimental features. Admin password and HTTPS each have a switch to turn them on or off; select one to open its settings.

### Admin UI Password

_If enabled, Companion will require a password to view any of the configuration pages. This does not make an installation secure, it is only designed to stop casual browsers. It does not protect the remote control protocols or the REST API._

- **Enable Locking**
  Whether to enable the admin password and lockout feature

- **Session Timeout (minutes, 0 for no timeout)**
  How long after being idle should the ui lock itself. If set to 0 then it does not automatically lock

- **Password**
  The password that must be entered to unlock the ui

### HTTPS Web Server

_An HTTPS server can be enabled for the Companion web interfaces should your deployment require it. It is never recommended to expose the Companion interface to the Internet and HTTPS does not provide any additional security for that configuration._

- **HTTPS Web Server**  
  Check to enable the HTTPS web server.

- **HTTPS Port**  
  The port number HTTPS is served on.

- **Certificate Type**  
  Select from "Self Signed" to use the native certificate generator or "External" to link to certificate files on the file system.

  **Common Name (Domain Name)**
  Enter the "Common Name" (typically a domain name or hostname) that the self signed certificate should be issued for.

  **Certificate Expiry Days**
  Select the number of days the self signed certificate should be issued for (365 days is the default)

  **Private Key File (full path)**
  The full file path for an external private key file.

  **Certificate File (full path)**
  The full file path for an external certificate file.

  **Chain File (full path)**
  Optional field to provide the full file path for an external chain file.
