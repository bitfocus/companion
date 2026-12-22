---
title: Custom Elements
sidebar_position: 3
description: Build your own reusable button elements out of other elements, with inputs.
slug: /config/custom-elements
---

:::warning[Beta]
Custom elements are new and still in beta. The way they behave may change in future releases.
:::

A custom element is a group of elements that you build once, and then add to any button, just like any other element. You can give it **inputs**, so each button that uses it can change what it draws.

Use them when the same design appears on many buttons. For example, a channel strip with a name, a level meter and a mute indicator. You draw it once, and each button only sets its inputs, such as the channel number.

Custom elements are the partner of [custom actions](./custom-actions.md) and [custom feedbacks](./custom-feedbacks.md). They work in the same way as the composite elements that some modules provide. You find them under **Building Blocks → Elements** in the sidebar.

## Creating a custom element

Click **Add Custom Element**, then select it in the list to open the editor. Give it a **Name** and a **Description**. These are what you see when you add the element to a button.

The editor has three tabs: **Elements**, **Inputs** and **Uses**.

![The custom element editor](images/custom-elements/editor-elements.png)

### Elements

This is the same editor as the **Style** tab of a button: a preview, the list of elements, and the properties of the selected one. You can use any element, including groups, the composite elements of your connections, and other custom elements.

A custom element has no canvas. It is drawn inside the bounds that each button gives it, and its positions and sizes are a percentage of those bounds. The preview shows it filling them. Use the aspect ratio picker under the preview to see how it looks in different shapes.

To see the room it gets on a button with a top bar, turn on the top bar with the button beside the aspect ratios, and pick the shape of the button. The top bar is dimmed, as it isn't part of the custom element. This shows a use that fills the button. For a use given smaller bounds, pick the shape of those bounds instead.

![The preview of a custom element, with the top bar of a button](images/custom-elements/preview-top-bar.png)

The preview draws each input with its default value. Variables of the button that uses it, such as `$(this:page)`, preview as `$NA`, as they only have a value on a button.

A custom element has no feedbacks or local variables of its own. To change how it looks on each button, give it inputs, and set them from the button.

### Inputs

Inputs are the options that appear on the element when you add it to a button. Inside the custom element, you read them with `$(options:<id>)`, in any expression or text. They work in the same way as the [inputs of a custom action](./custom-actions.md#inputs). For example, a missing input uses its default, and renaming an input keeps the values that each button has set, and the style overrides of their feedbacks which change it.

![Inputs of a custom element](images/custom-elements/inputs.png)

### Uses

The **Uses** tab lists every button and custom element that uses this custom element. An element that is disabled, or inside a disabled group, is marked as such.

![Uses of a custom element](images/custom-elements/uses.png)

## Using a custom element

A custom element shows up in a button's **Add element** list, under **Custom**, and in the same list in another custom element.

![Adding a custom element to a button](images/custom-elements/add-element.png)

Each use has the usual position, size, opacity and rotation, and a property for each input, under **Properties**. Like any other element property, an input can be an expression, and can be changed by a feedback's style overrides.

![A button using a custom element](images/custom-elements/using-element.png)

A custom element can't use itself, directly or through others. The list hides any custom element that would. If uses still loop (after an import, for example), the element that comes back round is drawn as `∞`, and each use of a custom element in the loop shows a warning saying which elements it goes through.

Custom elements can be used inside each other up to 8 deep. Any nested deeper is drawn as a placeholder, and the uses of the outermost show a warning. Each one is drawn once for each use, so keep the nesting shallow where you can.

## How custom elements work

A custom element is a definition. **Each button draws its own copy of it**, with its own inputs.

Inside a custom element, these variables have a value:

| Variable                                            | What it is                                                                                                                         |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `$(options:…)`                                      | The value of an input, for that use. A custom element used inside another sees only its own inputs, not those of the one it is in. |
| `$(this:…)`                                         | The **button that draws it**. When custom elements are used inside each other, `$(this:…)` is still the button.                    |
| `$(page:…)`                                         | The page variables of that button's page.                                                                                          |
| Custom, internal, connection and image library ones | The same as anywhere else.                                                                                                         |

It can't read the local variables of the button (`$(local:…)`), which are drawn as `$NA`. Pass them in through an input.

Reading a variable directly is quickest when every button should show the same thing. When each button should show something different, such as the level of its own channel, give the custom element an input for it, and set that input on each button.

Some things to know:

- **Editing the custom element** redraws every button that uses it straight away.
- **Deleting the custom element** draws every use of it as a missing element.
- A button's feedbacks can change the inputs of a use, with style overrides, but not the elements inside it.

## Example: Channel label

This element draws a channel's name over a coloured bar.

- **Inputs**: `name` (text, default `CH`), `color` (colour, default red)
- **Elements**:
  - **Bar**: a **Box** filling the element, with rounded corners and its colour set to the expression `$(options:color)`
  - **Label text**: a **Text** filling the element, with its text set to `$(options:name)`

Each of the buttons `CH 1` to `CH 3` adds **Channel label** along its bottom, and sets **Name** and **Color** to suit its channel. A feedback on a button could override **Color**, to show that the channel is muted.

![Three buttons using the same custom element](images/custom-elements/buttons.png)
