---
title: Action Recorder
sidebar_position: 6
description: Record actions onto buttons
slug: /config/buttons/action-recorder
---

The Action Recorder lets you build up a list of actions on a button by performing operations directly on a connected device (such as changing inputs on a switcher) rather than adding each action manually.

:::note
Very few modules currently support the Action Recorder. Whether your connection supports it depends on the module — check the module's documentation or presets for guidance.
:::

## Using the Action Recorder

1. Open **Action Recorder** from the sidebar.
2. In the toolbar, choose the **Connections** to record from. Only connections whose module supports action recording are listed.
3. Click **Record**, then perform the operations on your device that you want to capture (for example, switch a source on an ATEM).
4. The corresponding actions appear under **Recorded actions** as Companion detects them.
5. Click **Pause** when done. While paused, you can edit, reorder or remove the recorded actions, or **Clear** them all.
6. Click **Save to…** to add the actions to a button or trigger, or **Discard** to throw the session away.

## Notes

- Not all actions a module supports can be recorded; only operations the module explicitly reports back to Companion will appear.
- The recorder captures the state at the time of the operation. If you want to record a sequence with delays between steps, you may need to add `internal: Wait` actions manually after recording.
