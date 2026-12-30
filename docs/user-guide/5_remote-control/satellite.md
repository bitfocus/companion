---
title: Satellite Protocol
description: Companion Satellite protocol for remote surfaces.
---

The Satellite protocol allows remote surfaces (Stream Decks and other devices) to connect to a central Companion instance over the network. This is useful when the device is on a different machine or in a different room from where Companion is running.

The most common way to use this is with the [Companion Satellite](https://l.companion.free/q/YH8dZkH1Q) app, which runs on a remote machine and forwards connected surfaces to Companion over TCP or WebSockets.

## Setup

1. Install and run **Companion Satellite** on the remote machine.
2. In Companion's [Settings](../3_config/system/settings.md#satellite), confirm the **Satellite TCP Listen Port** (default: `16622`).
3. In Companion Satellite, point it at the IP address of the machine running Companion.
4. Once connected, the remote surfaces will appear in Companion's [Surfaces](../3_config/connect/surfaces.md) page, just like locally connected devices.

:::tip
If Companion is running behind a firewall or in Docker, make sure TCP port `16622` (and `16623` for WebSockets) is forwarded to the Companion host.
:::

## Encryption

A satellite client which supports it encrypts its connection, so nobody else on the network can see or change what it
sends. The client shows Companion's fingerprint when it first connects, and remembers it, so it can tell if something
else pretends to be Companion later. Companion's fingerprint is shown on the
[Satellites](../3_config/connect/surfaces.md#satellites) tab of the Surfaces page and in
[Settings](../3_config/system/settings.md#satellite).

Clients which don't encrypt their connection are still allowed, unless **Require encryption** is turned on in
[Settings](../3_config/system/settings.md#satellite).

## Approval

An encrypted client is let in when it first connects, and remembered. A client can be blocked from the
[Satellites](../3_config/connect/surfaces.md#satellites) tab, which refuses it each time it connects. An approved
client may add any surface.

To choose which clients are let in, turn on **Require approval** in [Settings](../3_config/system/settings.md#satellite).
A new client then has to be approved before it can add any surfaces:

1. Open the **Satellites** tab of the [Surfaces](../3_config/connect/surfaces.md#satellites) page. The client is listed as
   **Waiting for approval**, with the surfaces it wants to add.
2. Select it, and check that its **Fingerprint** matches the one the client shows.
3. Click **Approve**. It is approved again automatically each time it connects.

**Revoke approval** makes a client wait for approval again. Encrypted clients which connected before **Require approval**
was turned on were remembered as approved, and stay approved, so check the list after turning it on. Unencrypted clients
are only remembered once approved, so those let in while it was off must then be approved.

A client which doesn't encrypt its connection has no fingerprint, so it is approved by its address instead. The
approval stays with the address rather than the client: if the address is later given to another device, such as by
DHCP, that device is approved too. Turn on **Require encryption** to refuse such clients.

## Developer Documentation

If you are building your own Satellite client (for example, to connect a custom device), the full protocol specification is available in the [developer documentation](https://companion.free/for-developers/Satellite-API).
