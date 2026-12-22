---
title: Functions
sidebar_position: 2
description: Complete reference of expression functions.
---

There are various supported functions, and we are willing to add more. Let us know if you think something is missing.

The currently supported functions are:

### General operations

**length(val)**

Find the length of the item passed in.

- For strings, it will return the number of unicode graphemes
- For arrays, the number of elements
- For JSON or other objects, it will return the number of properties
- For numbers it will return the length of the string representation

eg `length("hello")` gives `5`, `length([5, 10, 15])` gives `3`, `length({a: 1, b: 2})` gives `2`

### Numeric operations

**round(val)**

Rounds a number to the nearest whole number.

eg `round(4.5)` gives `5`, `round(4.4)` gives `4`

**floor(val)**

Rounds down a number to a whole number.

eg `floor(4.9)` gives `4`

**ceil(val)**

Rounds up a number to a whole number.

eg `ceil(4.1)` gives `5`

**abs(val)**

Get the absolute value of a number.
If the value is negative, the positive will be returned.

eg `abs(-4)` and `abs(4)` both give `4`

**fromRadix(val, [radix])**

Converts a string from the specified radix to an int. The radix defaults to 10.

eg `fromRadix("f", 16)` gives `15`

**toRadix(val, [radix])**

Converts an int to a string in the specified radix, between 2 and 36. The radix defaults to 10.

eg `toRadix(15, 16)` gives `"f"`

**toFixed(val, dp)**

Convert a number to a fixed precision string, with the specified number of digits after the decimal place.

eg `toFixed(3.14159, 2)` gives `"3.14"`, `toFixed(3, 2)` gives `"3.00"`

**isNumber(val)**

Check if the value is a number.

eg `isNumber(5)` and `isNumber("5")` give `true`, `isNumber("five")` gives `false`

**max(val, val2, [val3, ...])**

Finds the largest of the provided values.

eg `max(3, 7, 5)` gives `7`. A common use is to stop a value going below a limit: `max(0, $(custom:countdown))` never goes below 0.

**min(val, val2, [val3, ...])**

Finds the smallest of the provided values.

eg `min(3, 7, 5)` gives `3`. Combine with `max` to clamp a value to a range: `min(100, max(0, $(custom:level)))` keeps the value between 0 and 100.

**randomInt([min], [max])**

Generate a random integer in the specified range (inclusive). If not provided, the range is 0 to 10.

eg `randomInt(1, 6)` gives a dice roll between 1 and 6.

**log(v, [base])**

Calculate the logarithm of a number. With no base, returns the natural logarithm (base e). With a base, returns the logarithm to that base.

eg `log(8, 2)` gives `3`, `log(1000, 10)` gives `3`

**log10(v)**

Calculate the base 10 logarithm of a number.

eg `log10(1000)` gives `3`

**exp(v)**

Calculate e raised to the power of a number (the inverse of the natural logarithm).

eg `exp(0)` gives `1`. The value of e itself is `exp(1)`.

**sqrt(v)**

Calculate the square root of a number.

eg `sqrt(9)` gives `3`

**cbrt(v)**

Calculate the cube root of a number.

eg `cbrt(8)` gives `2`

**pow(base, exponent)**

Calculate the base raised to the power of the exponent. Equivalent to the `**` operator, but available as a function for clarity and for those used to other languages.

eg `pow(2, 10)` gives `1024`

**sin(v)**

Takes an angle in radians and calculates the sine of the angle.

eg `sin(0)` gives `0`

**cos(v)**

Takes an angle in radians and calculate the cosine of the angle.

eg `cos(0)` gives `1`

**tan(v)**

Takes an angle in radians and calculate the tangent of the angle.

eg `tan(0)` gives `0`

**asin(v)**

Takes a number and calculates the inverse sine angle of the number in radians.

eg `asin(0)` gives `0`

**acos(v)**

Takes a number and calculates the inverse cosine angle of the number in radians.

eg `acos(0)` gives `PI / 2`

**atan(v)**

Takes a number and calculates the inverse tangent angle of the number in radians.

eg `atan(0)` gives `0`

**asinh(v)**

Calculate the inverse hyperbolic sine of a number.

eg `asinh(0)` gives `0`

**acosh(v)**

Calculate the inverse hyperbolic cosine of a number.

eg `acosh(1)` gives `0`

**atanh(v)**

Calculate the inverse hyperbolic tangent of a number.

eg `atanh(0)` gives `0`

The constant `PI` is also available as a value, eg `2 * PI`.

### String operations

**trim(val)**

Trims any whitespace at the beginning and end of the string.

eg `trim("  hello  ")` gives `"hello"`

**strlen(val)**

Find the length of the given string. For Unicode strings this will count the code units not the graphemes, so emoji and some other characters count as more than one.

**substr(val, indexStart, indexEnd)**

substr() extracts characters from indexStart up to but not including indexEnd. For Unicode strings, this will count based on the code units not the graphemes.

eg `substr("Companion", 0, 3)` gives `"Com"`, `substr("Companion", -3)` gives `"ion"`

- If indexStart &gt;= str.length, an empty string is returned.
- If indexStart &lt; 0, the index is counted from the end of the string. More formally, in this case, the substring starts at max(indexStart + str.length, 0).
- If indexStart is omitted, undefined, or cannot be converted to a number, it's treated as 0.
- If indexEnd is omitted, undefined, or cannot be converted to a number, or if indexEnd &gt;= str.length, substr() extracts to the end of the string.
- If indexEnd &lt; 0, the index is counted from the end of the string.
- If indexEnd &lt;= indexStart after normalizing negative values, an empty string is returned.

:::tip
If you don't want the behaviour of negative numbers, you can use `max(0, index)` to limit the value to never be below 0.
:::

**split(str, separator)**

Split a string based on a separator

eg `split("1:30:45", ":")` gives `["1", "30", "45"]`, so `split($(internal:time_hms), ":")[0]` gives the current hour

**join(arr, separator)**

Join an array of values into a single string separated by the specified separator

eg `join([1, 30, 45], ":")` gives `"1:30:45"`

**concat(str1, [str2, ...])**

Combine one or more values into a single string

eg `concat("Cam ", $(custom:camera))` gives `"Cam 2"` when the variable is `2`. Remember that the `+` operator only adds numbers, so this (or a template string) is how to join text.

**includes(val, find)**

Check if a string contains a specific value

eg `includes("Companion is great!", "great")` gives `true`

**indexOf(val, find, offset)**

Find the index of the first occurrence of a value within the provided string. For Unicode strings, this will count based on the code units not the graphemes.

Optionally provide an offset to begin the search from, otherwise it starts from position 0 (the beginning).

If the value isn't found, it will return -1, otherwise the index of the first occurrence.

**lastIndexOf(val, find, offset)**

Find the index of the last occurrence of a value within the provided string, searching from the end. For Unicode strings, this will count based on the code units not the graphemes.

Optionally provide an offset to begin the search from, searching from the end.

If the value isn't found, it will return -1, otherwise the index of the last occurrence. The beginning is position 0.

**toUpperCase(val)**

Converts all characters in a string to uppercase

eg `toUpperCase($(custom:scene_name))` gives `"INTERVIEW"` when the variable is `Interview`

**toLowerCase(val)**

Converts all characters in a string to lowercase

eg `toLowerCase("Interview")` gives `"interview"`

**replaceAll(val, find, replace)**

Searches a string for a specific value, and then replaces all instances of that value with a new string

eg `replaceAll("This is great!", "This", "Companion")` gives `Companion is great!`

**stringCompare(a, b)**

Compare two strings for sorting purposes, using locale-aware comparison. Returns a negative number if `a` sorts before `b`, `0` if they are equal, or a positive number if `a` sorts after `b`.

This is most useful as a comparator for `arraySort` when ordering arrays of strings or objects.

eg `arraySort(["banana", "apple", "cherry"], (a, b) => stringCompare(a, b))` gives `["apple", "banana", "cherry"]`

**encode(str, enc)**

Encode a string to the requested format ('hex','base64'). If `enc` is missing, `latin1` will be used.

eg `encode("Companion","hex")` gives `"436f6d70616e696f6e"`

**decode(str, enc)**

Decode a string from the requested format ('hex','base64'). If `enc` is missing, `latin1` will be used.

eg `decode("436f6d70616e696f6e","hex")` gives `"Companion"`

**encodeURI(str)**

Encodes a string as a valid Uniform Resource Identifier (URI)

eg `encodeURI('hello world&1')` gives `"hello%20world&1"`

**decodeURI(str)**

Gets the unencoded version of an encoded Uniform Resource Identifier (URI)

eg `decodeURI('hello%20world&1')` gives `"hello world&1"`

**encodeURIComponent(str)**

Encodes a string as a valid component of a Uniform Resource Identifier (URI)

eg `encodeURIComponent('hello world&1')` gives `"hello%20world%261"`

**decodeURIComponent(str)**

Gets the unencoded version of an encoded component of a Uniform Resource Identifier (URI)

eg `decodeURIComponent('hello%20world%261')` gives `"hello world&1"`

### Color operations

These functions produce, inspect and manipulate colors. Anywhere a color is accepted it can be given as a CSS color string (`"#f00"`, `"rgb(255 0 0)"`, `"hsl(0, 100%, 50%)"`, or a CSS color keyword such as `"red"`), a 24-bit `0xRRGGBB` number (as produced by the color pickers), or a channel object returned from one of the `colorTo*` functions. Values that aren't a color give `null`.

**rgb(r, g, b, ?a)** / **rgba(r, g, b, ?a)**

Build a color from red, green and blue channels (each 0–255), with an optional alpha (0–1). Returns an `rgb()`/`rgba()` string.

Called with a single color argument instead of channels, it re-formats that color as `rgb()`, eg `rgb("#336699")` gives `"rgb(51, 102, 153)"`.

eg `rgb(255, 0, 0)` gives `"rgb(255, 0, 0)"`, `rgb(255, 0, 0, 0.5)` gives `"rgba(255, 0, 0, 0.5)"`

**hsl(h, s, l, ?a)** / **hsla(h, s, l, ?a)**

Build a color from hue (0–360), saturation and lightness (each 0–100), with an optional alpha (0–1). Returns an `hsl()`/`hsla()` string. Called with a single color argument, it re-formats that color as `hsl()`.

eg `hsl(0, 100, 50)` gives `"hsl(0, 100%, 50%)"`

**hsv(h, s, v, ?a)**

Build a color from hue (0–360), saturation and value (each 0–100), with an optional alpha (0–1). Returns an `rgb()`/`rgba()` string. Called with a single color argument, it converts that color.

eg `hsv(0, 100, 100)` gives `"rgb(255, 0, 0)"`

**colorToRgb(color)** / **colorToHsl(color)** / **colorToHsv(color)**

Split a color into an object of its channels, eg `colorToRgb("#ff0000")` gives `{ r: 255, g: 0, b: 0, a: 1 }`, `colorToHsl("#ff0000")` gives `{ h: 0, s: 100, l: 50, a: 1 }`.

**colorToHex(color)**

Convert a color into a `"#rrggbb"` hex string, eg `colorToHex("rgb(255, 0, 0)")` gives `"#ff0000"`.

**isColor(value)**

Check whether a value is a color that these functions can parse. eg `isColor("#ff0000")` gives `true`, `isColor("notacolor")` gives `false`.

**colorAlpha(color, alpha)**

Set the alpha (0–1) of a color. Returns an `rgb()`/`rgba()` string.

eg `colorAlpha("#ff0000", 0.5)` gives `"rgba(255, 0, 0, 0.5)"`

**colorLighten(color, ?amount)** / **colorDarken(color, ?amount)**

Lighten or darken a color by the given amount (0–1, default `0.1`). Returns an `rgb()`/`rgba()` string.

eg `colorLighten("#808080", 0.2)` returns a lighter grey.

**colorSaturate(color, ?amount)**

Saturate a color by the given amount (0–1, default `0.1`). A negative amount desaturates. Returns an `rgb()`/`rgba()` string.

**colorInvert(color)**

Invert a color. Returns an `rgb()`/`rgba()` string, eg `colorInvert("#000000")` gives `"rgb(255, 255, 255)"`.

**colorMix(colorA, colorB, ?ratio)**

Mix two colors together in CIE Lab space. The ratio (0–1, default `0.5`) is how much of the second color to take. Returns an `rgb()`/`rgba()` string.

eg `colorMix("#ff0000", "#0000ff")` gives the color halfway between red and blue.

**colorIsDark(color)**

Check whether a color is dark enough to want light text on top of it. Returns a boolean.

eg `colorIsDark("#000000")` gives `true`, `colorIsDark("#ffffff")` gives `false`.

### Variable operations

**parseVariables(string, ?undefinedValue)**

In some cases you may need nested variable evaluation (for example `$(custom:$(custom:b))`). The expression parser does not support that nested variable syntax directly. To evaluate nested variables inside an expression, pass the string to `parseVariables`, which will interpret string-variable and template syntax.

Optionally, you can provide the value to substitute in when a variable is `undefined`. This should be a string.

eg `parseVariables('$(custom:$(custom:b))')`

**getVariable(string) or getVariable(string, string)**

Dynamically fetch a variable value.

Note: when possible, prefer using the `$(internal:time_hms)` syntax, as it allows for Companion to statically detect the usage and auto-rename the reference when needed.

eg `getVariable('internal:time_hms')` or `getVariable('internal', 'time_hms')`

**blink(number, ?number)**

Generate a pulsing 0/1 value that alternates between on/off.  
The provided number specifies the duration of each cycle in milliseconds, with a minimum of 100.  
The second parameter is an optional value between 0 - 1 which specifies the portion of the time to spend in the on state. It defaults to 0.5.

eg `blink(1000)` to flash once a second, on for 500ms then off for 500ms. `blink(1000, 0.25)` flashes once a second, on for 250ms off for 750ms

:::tip[TIPS]

- The 0/1 returned from this function can be treated as a boolean, you do not need to explicitly do this yourself
- If you prefer specifying the number of flashes per second, use `1000/n` for the first parameter. For example, to flash three times per second write `blink(1000/3)`.

:::

**oscillate(period, ?waveform, ?phase)**

Generate a value which smoothly cycles between 0 and 1. This is useful for animating a button, such as pulsing
the opacity of an element, sweeping a gauge, or slowly changing a color.

- `period` is how long each cycle takes, in milliseconds. The minimum is 100.
- `waveform` is the shape of the cycle:
  - `'sine'` (the default) starts at 0, rises smoothly to 1 halfway through the cycle, and falls back to 0.
  - `'triangle'` rises steadily from 0 to 1 and falls back again.
  - `'sawtooth'` rises steadily from 0 to 1, then jumps straight back to 0.
  - `'square'` is 1 for the first half of the cycle and 0 for the second half.
- `phase` shifts the cycle by a fraction of the period, from 0 to 1. Use this to make several oscillators run
  out of step with each other. For example, with a `phase` of `0.5` the value is 1 when an oscillator without a
  phase is 0.

eg `oscillate(2000) * 100` as the **Opacity** of an element makes it fade in and out every 2 seconds.

eg `oscillate(1000, 'sawtooth')` rises from 0 to 1 every second.

All oscillators with the same period are kept in step with each other, even across different buttons.

:::note
`oscillate` is updated 10 times a second, so very short periods will look jumpy. It can be used for the
properties of button elements, in feedbacks, in local and expression variables, and in trigger conditions. It
can't be used in action options, as an action only runs at a single moment rather than being continually
updated.
:::

### Bool operations

**bool(val)**

Convert a value into a boolean.

Any of the following will be interpreted as true:

- any non-zero number
- any non-empty string, except `"false"` and `"0"`

Everything else (`0`, `""`, `"false"`, `"0"`, `false`, `null` and `undefined`) will be false.

This is particularly useful for variables which hold their value as text — in a plain condition the text `"false"` would count as true, but `bool($(obs:streaming))` gives the expected result.

### Object/Array operations

**jsonpath(obj, path)**

Perform a jsonpath query on an object or array. This is useful for picking several values out of connections which expose complex data as a single variable, using wildcards or filters.

To read a single value at a known position, [property access](index.md#objects-and-arrays) is simpler: `$(custom:state).scenes[0].name`.

The input can either be an object or a stringified object. The output will match the input format

eg with a variable holding `{ "scenes": [{ "name": "Camera 1", "live": false }, { "name": "Slides", "live": true }] }`:

- `jsonpath($(custom:state), '$.scenes[*].name')` gives `["Camera 1", "Slides"]`
- `jsonpath($(custom:state), '$.scenes[?(@.live)].name')` gives `["Slides"]`

You can see more examples of how to use this at: https://jsonpath.com/

**jsonparse(str)**

Parse a string of json into an object.

If this encounters invalid input, it will return null instead of throwing an error.

eg: `jsonparse('{"a":1}')` will be an object `{ a: 1 }`

**jsonstringify(obj)**

Convert an object into a json string.

If this encounters invalid input, it will return null instead of throwing an error.

eg: `jsonstringify({ a: 1 })` will be a string containing `{"a":1}`

**arrayIncludes(arr, val)**

Check if an array includes a value

If this encounters invalid input, it will return false

**arrayIndexOf(arr, val, [offset])**

Find the index of the first occurrence of a value within the provided array.

Optionally provide an offset to begin the search from, otherwise it starts from position 0 (the beginning).

If the value isn't found, it will return -1, otherwise the index of the first occurrence.

**arrayLastIndexOf(arr, val, offset)**

Find the index of the last occurrence of a value within the provided array, searching from the end.

Optionally provide an offset to begin the search from, searching from the end.

If the value isn't found, it will return -1, otherwise the index of the last occurrence. The beginning is position 0.

**arraySlice(arr, start, end)**

Return a shallow copy of a portion of an array, without changing the original.

`start` is the index to begin from (0 is the beginning) and `end` is the index to stop before. Both are optional, and negative values count back from the end.

`arraySlice([1, 2, 3, 4, 5], 1, 3)` gives `[2, 3]`.

If this encounters invalid input, it will return undefined.

**arrayConcat(...arrays)**

Combine multiple arrays into a single new array. Any argument that isn't an array is wrapped as a single element.

`arrayConcat([1, 2], [3, 4], 5)` gives `[1, 2, 3, 4, 5]`.

**arrayFlat(arr)**

Flatten a nested array by one level. `arrayFlat([1, [2, 3], [4, [5]]])` gives `[1, 2, 3, 4, [5]]`.

If this encounters invalid input, it will return undefined.

### Array iteration operations

These run a function (usually an arrow function `x => ...`) over each element of an array. Most callbacks receive `(element, index)`, while `arrayReduce` receives `(accumulator, element, index)`. They are most powerful combined with arrow functions — see [Advanced expressions](scripting.md#functions).

**arrayMap(arr, fn)**

Return a new array with `fn` applied to every element. `arrayMap([1, 2, 3], x => x * 2)` gives `[2, 4, 6]`.

**arrayFilter(arr, fn)**

Return a new array containing only the elements for which `fn` returns true. `arrayFilter([1, 2, 3, 4], x => x % 2 === 0)` gives `[2, 4]`.

**arrayReduce(arr, fn, initial)**

Combine all elements into a single value. `fn` receives the running accumulator and the current element. `arrayReduce([1, 2, 3, 4], (sum, x) => sum + x, 0)` gives `10`.

**arrayForEach(arr, fn)**

Run `fn` for each element, for its side effects (such as building up a value). Returns nothing.

**arrayFind(arr, fn)** / **arrayFindIndex(arr, fn)**

Return the first element (or its index) for which `fn` returns true, or `undefined` / `-1` if none match.

**arraySome(arr, fn)** / **arrayEvery(arr, fn)**

Return whether `fn` returns true for at least one element (`arraySome`) or for all elements (`arrayEvery`).

**arraySort(arr, fn)**

Return a sorted copy of the array (the original is not changed). Without a comparator the elements are sorted as strings; provide `fn(a, b)` returning a negative, zero or positive number to control the order. `arraySort([3, 1, 2], (a, b) => a - b)` gives `[1, 2, 3]`.

To sort strings (or objects by a string property) use `stringCompare` as the comparator, eg `arraySort($(custom:names), (a, b) => stringCompare(a, b))`. See [stringCompare](#string-operations) for details.

**arrayReverse(arr)**

Return a reversed copy of the array.

**objectKeys(obj)** / **objectValues(obj)**

Return the keys or values of an object (or array) as an array.

### Time operations

**unixNow()**

Get the current unix time in milliseconds.

**timestampToSeconds(timestamp)**

Convert a timestamp of format 'HH:MM:SS' into the number of seconds it represents.

eg `00:10:15` gives 615

You can do the reverse of this with `secondsToTimestamp(str)`

**secondsToTimestamp(seconds, format)** / **msToTimestamp(milliseconds, format)**

Convert a number of seconds or milliseconds into a formatted timestamp string. The default format is 'n:HH:mm:ss' for seconds and 'n:HH:mm:ss.SSS' for milliseconds.

By supplying the format parameter, you can choose which components will be included in the output string.

The following components are allowed:

- `n` - minus sign
- `dd` - days
- `HH` / `hh` - 12 hour / 24 hours
- `mm` - minutes
- `ss` - seconds
- `S` / `SS` / `SSS` - milliseconds (only for `msToTimestamp`), in varying levels of accuracy (1/100 seconds, 1/10 seconds, or milliseconds)
- `a` - AM/PM decorator

Using multiple characters to control padding length (e.g., `HHH` for 3-digit hours, `ssss` for 4-digit seconds). Milliseconds (`S`) support 1-3 digits.

eg `secondsToTimestamp(685, 'mm:ss')` gives `"11:25"`, and `secondsToTimestamp($(custom:remaining), 'HH:mm:ss')` formats a countdown variable as a clock.

By default, time components show modulo values (e.g., hours modulo 24, minutes modulo 60). To show the total value instead, wrap the unit in brackets `[unit]`. For example, `[HH]:mm:ss` will display total hours instead of hours modulo 24, and `[mm]:ss` will display total minutes instead of minutes modulo 60. Only one unit can be marked as largest per format string, and only `H`, `h`, `m`, or `s` can be used as the largest unit.

**timeOffset(timestamp, offset, 12hour)**

Offset a provided timestamp (supporting `hours:minutes` or `hours:minutes:seconds`) by a given number of hours, minutes, or seconds, and optionally return in 12 hour format.

eg `timeOffset($(internal:time_hms), -5)` will return the hours, minutes, and seconds, of 5 hours prior to the current time.

The offset also supports a timestamp, so `timeOffset($(internal:time_hms), "01:30:00", true)` will add 1 hour and 30 minutes to the current time, and return a 12 hour clock adjusted to that time.

**timeDiff(fromTime, toTime)**

Return the number of seconds between 2 timestamps. Timestamps support `hours:minutes`, `hours:minutes:seconds`, and `YYYY-MM-DDTHH:mm:ss.sssZ`.

eg `timeDiff($(internal:time_hms), "18:00:00")` will return the seconds until `18:00:00` on the same day, and after that time will return a negative value.
An example using a Date Time String could be `timeDiff($(internal:time_hms), "2024-07-04T20:00-04:00")` which would return the number of seconds from the current Companion time until 4th July 2024, 8pm, in the UTC-4 Timezone.

The returned seconds can also be used within `secondsToTimestamp` to format the result as needed.

### Date operations

**parseDate(value)**

Parse a date value and return the Unix timestamp in milliseconds. Accepts:

- Numbers: treated as Unix milliseconds
- Strings: parsed using JavaScript's [`Date()` constructor](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/Date). ISO 8601 format (e.g. `"2024-06-15T14:30:00Z"`) is recommended for reliable results. Ambiguous formats like `MM/DD/YYYY` are not reliably supported.

Returns `null` if the value cannot be parsed.

eg `parseDate("2024-06-15T12:00:00Z")` returns the Unix ms for that date.

The returned value is Unix ms, the same format as `unixNow()`, so it can be used with all other date functions.

**dateYear(value, timezone?)**, **dateMonth(value, timezone?)**, **dateDay(value, timezone?)**

Extract date components from a date value (Unix ms or date string).

- `dateYear` returns the full year (e.g. 2024)
- `dateMonth` returns the month from 1 (January) to 12 (December)
- `dateDay` returns the day of the month from 1 to 31

eg `dateYear(unixNow())` returns the current year, `dateMonth(unixNow(), 'UTC')` returns the current month in UTC.

**dateHour(value, timezone?)**, **dateMinute(value, timezone?)**, **dateSecond(value, timezone?)**

Extract time components from a date value.

- `dateHour` returns 0–23
- `dateMinute` returns 0–59
- `dateSecond` returns 0–59

eg `dateHour(unixNow())` returns the current hour in local time, `dateHour(unixNow(), 'America/New_York')` returns the current hour in New York.

**dateWeekday(value, timezone?)**

Returns the day of the week as a number: 0 = Sunday, 1 = Monday, ..., 6 = Saturday.

eg `dateWeekday(unixNow())` returns today's weekday number.

**dateFormat(value, formatString, timezone?, locale?)**

Format a date value into a custom string representation. The format string uses [dayjs-compatible tokens](https://day.js.org/docs/en/display/format):

| Token                       | Description                | Example                 |
| --------------------------- | -------------------------- | ----------------------- |
| `YYYY` / `YY`               | Year                       | 2024 / 24               |
| `MMMM` / `MMM` / `MM` / `M` | Month                      | June / Jun / 06 / 6     |
| `dddd` / `ddd` / `DD` / `D` | Day of week / Day of month | Saturday / Sat / 05 / 5 |
| `HH` / `H`                  | 24-hour hour               | 09 / 9                  |
| `hh` / `h`                  | 12-hour hour               | 09 / 9                  |
| `mm` / `m`                  | Minutes                    | 05 / 5                  |
| `ss` / `s`                  | Seconds                    | 03 / 3                  |
| `SSS`                       | Milliseconds               | 123                     |
| `A` / `a`                   | AM/PM                      | AM / am                 |

Pass `'iso'` as the format to get an ISO 8601 string (always UTC): `dateFormat(value, 'iso')` returns `"2024-06-15T14:30:00.000Z"`

eg `dateFormat(unixNow(), 'YYYY-MM-DD HH:mm:ss')` returns something like `"2024-06-15 14:30:00"`

eg `dateFormat(unixNow(), 'dddd, MMMM D, YYYY')` returns something like `"Saturday, June 15, 2024"`

Month (`MMMM` / `MMM`) and weekday (`dddd` / `ddd`) names are localized. By default they follow the system locale (matching the `internal:date_weekday` variable), so on a French system the example above returns `"samedi, juin 15, 2024"`. Pass an explicit [BCP 47 locale](https://en.wikipedia.org/wiki/IETF_language_tag) as the fourth argument to override, eg `dateFormat(unixNow(), 'dddd', 'UTC', 'fr')` returns `"samedi"` and `dateFormat(unixNow(), 'dddd', 'UTC', 'en')` forces English regardless of the system locale.

**dateAdd(value, amount, unit)**

Add (or subtract) a duration from a date value. Returns the result as Unix timestamp in milliseconds.

Supported units: `seconds`, `minutes`, `hours`, `days`, `weeks`, `months`, `years` (both singular and plural).

Use a negative amount to subtract time.

eg `dateAdd(unixNow(), 7, 'days')` returns the Unix ms for 7 days from now

eg `dateFormat(dateAdd(unixNow(), 1, 'months'), 'YYYY-MM-DD')` formats the date 1 month from now

Note: when adding months, if the resulting day exceeds the target month's length, the date overflows into the next month (e.g. January 31 + 1 month overflows into March, not February).

:::tip
The date component functions and `dateFormat` accept an optional IANA timezone string (e.g. `'UTC'`, `'Europe/London'`, `'America/New_York'`). When omitted, the timezone set in [Settings](../3_config/system/settings.md#general) is used. All date functions return `null` (or `''` for `dateFormat`) for invalid input.
:::
