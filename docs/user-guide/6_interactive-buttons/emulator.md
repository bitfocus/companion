---
title: Emulator
description: Browser-based Stream Deck emulator for testing setups.
---

The **Emulator** provides a simple grid of buttons in your browser. It interacts with Companion just like a physical Stream Deck and can be used to test setups or give someone a low-cost set of buttons.

![Emulator](images/emulator.png 'Emulator')

By default no emulators are created on new installs of Companion. Since Companion 3.0 it's possible to have multiple emulators. An emulator can be viewed from multiple locations at once, but they all share the same Companion page. Using multiple emulators allows different people to view different pages simultaneously.

## Keyboard control

While an emulator is open in a browser tab, the keyboard can press its buttons:

- **Keyboard grid**: the keys `1`–`0`, `Q`–`P`, `A`–`;` and `Z`–`/` press the buttons of the first four rows, by their position on the keyboard. This is on by default, and can be turned off with _Enable keyboard grid_.
- **Remotes**: _Enable support for Logitech R400/Mastercue/DSan_ makes the keys these presentation remotes send press buttons 1/0 to 3/0 (and 1/1 and 2/1 for the Logitech start and stop).
- **Custom key mappings**: any key can press any button. Add a row with the key (pick it from the list, or click the keyboard button and press it) and the row and column of the button, counted from 0. Custom mappings take priority over the grid and the remotes, and a key mapped twice presses the button with the lowest row (then column). This is handy for foot pedals and page turners, which often send the arrow or page keys.

![The keyboard settings of an emulator, with a foot pedal's Page Up and Page Down keys mapped to two buttons](images/emulator-keyboard.png 'Emulator keyboard settings')

Keys pressed while holding Ctrl, Alt or Cmd are ignored, so browser shortcuts such as switching tab don't press buttons. A key which presses a button doesn't also do what it normally does in the browser, so a mapped F5 doesn't reload the page.

Additional settings for each emulator are available in the [Surfaces page](../3_config/connect/surfaces.md#surface-settings).
