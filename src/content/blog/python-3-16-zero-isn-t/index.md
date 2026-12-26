---
title: 'Python 3.16: zero isn''t a missing value'
description: Python 3.16's preview ?? operator keeps zero intact when choosing defaults. Follow one retry-count selector, including a version for stable Python.
pubDate: 2026-12-26
category: programming
tags:
  - Python
  - PEP 824
  - Software Engineering
cover: ./cover.webp
coverAlt: An empty measuring cup sits beneath a glass dome, with three colourful wooden counters on the workbench outside.
share:
  linkedin: |-
    Ask for zero retries. Select five. Lovely.

    An or chain makes a Python configuration selector wonderfully short, but it also throws away a deliberate zero. Python 3.16's preview ?? operator expresses the rule we actually want: fall back only for None.

    This walkthrough follows one selector through the original bug, a suspiciously convincing half-fix and proper validation. There's an equivalent version for stable Python too. Respecting zero shouldn't require putting an alpha release into production.

    #Python #Programming #SoftwareEngineering
  x: Ask for zero retries, select five. Beautifully short Python, unfortunately wrong. A walkthrough of Python 3.16's preview ?? operator, the half-fix that still loses zero, and an equivalent version for stable Python.
  bluesky: Zero retries should stay zero. Python 3.16's preview ?? operator makes None-only defaults clearer. One selector, a half-finished fix and a stable-Python version, without the alpha-testing excitement.
  threads: 'Change one or to ?? and command-line zero works. Leave the other or alone and configured zero still disappears. A wonderfully incomplete improvement. Follow the whole fix with Python 3.16''s preview operator, validation and an equivalent version for stable Python. #Python'
  mastodon: |-
    Zero is a setting, not permission to pick another number. One retry-count selector shows where or loses zero, how Python 3.16's preview ?? operator fixes it, and why a partial conversion leaves half the bug intact. Includes validation and a stable-Python version, at the terrible cost of two if statements.

    #Python #Programming #SoftwareEngineering
  facebook: Ask for zero retries, select five. Our Python is beautifully short and rather less beautifully correct. A worked example of Python 3.16's preview ?? operator, with the same fix for stable Python.
---

If you ask for zero retries, you should get zero retries. Not five, not three, and certainly not a ‘helpful’ default. Python 3.16's `??` operator is a useful addition because it lets us choose a fallback only when a value is `None`.

It's available in the [3.16.0a3 developer preview](https://www.python.org/downloads/release/python-3160a3/), released on 15th December 2026, not stable Python 3.15. We'll finish with a stable-Python version; saving two `if` statements isn't worth putting an alpha into production.

Let's use an imaginary tool: command-line value first, configuration second, then `3`. `None` means unspecified; `0` means no retries.

## Choosing defaults with or

Our arguments represent already-parsed input and an already-loaded configuration dictionary. Here's a satisfyingly short way to get the wrong answer:

```python
def choose_retries(cli_retries, config):
    return cli_retries or config.get('retries') or 3

print(choose_retries(0, {'retries': 5}))
print(choose_retries(None, {'retries': 0}))
print(choose_retries(None, {}))
```

The expected printed values are `5`, `3` and `3`. Ask for zero on the command line and you get five. Put zero in the configuration instead and you get three. Only the final call, where nothing is specified, does what we intended.

The problem is right there on the return line: **`or` checks truthiness, not whether something was specified**. It returns its left value if that value is truthy; otherwise it evaluates and returns the right expression. It doesn't necessarily return a boolean.

Both `0` and `None` are false in a truth test. Our first call therefore skips zero and takes five; our second skips both `None` and zero, eventually reaching three.

Python also treats `False` and an empty string as false, as the [truth-value rules](https://docs.python.org/3.15/builtins/stdtypes.html#truth-value-testing) explain. Those rules are useful. They just aren't the rules we gave our tool.

## Keep zero with ??

Let's be less creative about what zero means. We change both fallback points to [`??`](https://docs.python.org/3.16/reference/expressions.html#boolean-operations):

```python
def choose_retries(cli_retries, config):
    return cli_retries ?? config.get('retries') ?? 3

print(choose_retries(0, {'retries': 5}))
print(choose_retries(None, {'retries': 0}))
print(choose_retries(None, {}))
```

Now the expected values are `0`, `0` and `3`. The same inputs, but this time we respect them:

- In the first call, command-line `0` isn't `None`, so we return it without evaluating the configuration lookup.
- In the second, command-line `None` takes us to the lookup. The configured `0` isn't `None`, so we keep it.
- In the third, the lookup returns `None` for the missing key, so we reach `3`.

That's **short-circuit evaluation**. The chain considers values from left to right, stopping as soon as it gets one that isn't `None`. Later expressions aren't evaluated.

What if you put `{'retries': None}` in the configuration? `.get('retries')` returns the stored `None` unchanged. With no command-line value, we reach `3` again.

Our example deliberately treats a missing key and a stored `None` as unspecified. We're checking the value, not whether the dictionary contains the key.

## Fixing only half the selector

Of course, we could replace only the first `or`, check the first call and congratulate ourselves on a successful refactor:

```python
def choose_retries(cli_retries, config):
    return cli_retries ?? config.get('retries') or 3

print(choose_retries(0, {'retries': 5}))
print(choose_retries(None, {'retries': 0}))
print(choose_retries(None, {}))
```

Command-line zero now works. Configured zero still becomes three. The expected values are `0`, `3` and `3`: if you check only the first call, the change looks like a complete fix.

[`or` binds more tightly than `??`](https://peps.python.org/pep-0824/#precedence). Python therefore groups the return expression as `cli_retries ?? (config.get('retries') or 3)`.

When the command-line value is zero, we skip the whole expression on the right. When it's `None`, we evaluate that expression, including the remaining `or` which still discards configured zero.

Both fallback points need the same rule. Here's the complete repair:

```python
def choose_retries(cli_retries, config):
    return cli_retries ?? config.get('retries') ?? 3

print(choose_retries(0, {'retries': 5}))
print(choose_retries(None, {'retries': 0}))
print(choose_retries(None, {}))
```

Both zeros now survive. Their position in our list of settings no longer changes what zero means.

## Reject the wrong value

A supplied `-1` is definitely present. It's also rubbish as a retry count, and I don't want to hide that mistake by quietly selecting a different number.

For this tool, we'll accept only exact built-in integers from zero upwards. First we choose the count, then we validate it:

```python
def choose_retries(cli_retries, config):
    retries = cli_retries ?? config.get('retries') ?? 3
    if type(retries) is not int:
        raise TypeError('retries must be an integer')
    if retries < 0:
        raise ValueError('retries must be zero or greater')
    return retries

print(choose_retries(0, {'retries': 5}))
print(choose_retries(None, {'retries': 0}))
print(choose_retries(None, {}))
```

The assignment selects the first value that isn't `None`, not the first *valid* value. A negative number, `False` or `'0'` stops selection just as zero does. The following checks decide whether we accept it.

The exact-type check is deliberate. Python's [`bool` is a subclass of `int`](https://docs.python.org/3.15/builtins/stdtypes.html#boolean-type-bool), but our count must be an actual built-in integer. `type(retries) is not int` rejects booleans, floats, strings and integer subclasses under that strict contract.

If you supply a negative integer, it passes the type check, then the range check raises `ValueError`. We don't fall back to three simply because three would be less embarrassing.

Here are the expected checks for our validated selector:

| Command-line value | Configuration | Expected result |
| --- | --- | --- |
| `0` | `{'retries': 5}` | `0` |
| `None` | `{'retries': 0}` | `0` |
| `None` | `{}` | `3` |
| `None` | `{'retries': None}` | `3` |
| `2` | `{'retries': 0}` | `2` |
| `None` | `{'retries': -1}` | `ValueError` |
| `False` | `{'retries': 5}` | `TypeError` |
| `None` | `{'retries': '0'}` | `TypeError` |
| `0.0` | `{}` | `TypeError` |

We're validating only the chosen count. A valid command-line value leaves the lower-priority configuration entry unused, including its validation. This function selects a number; it doesn't check the entire configuration or perform any retries.

## The stable-Python version

Now, you could ask why we need an operator when explicit `None` checks already work. They do. The useful bit is a compact way to express our rule, not a previously impossible feat of default selection.

Older interpreters can't parse `??`. For stable Python 3.15, we can keep exactly the same behaviour, at the terrible cost of two `if` statements:

```python
def choose_retries(cli_retries, config):
    retries = cli_retries
    if retries is None:
        retries = config.get('retries')
    if retries is None:
        retries = 3
    if type(retries) is not int:
        raise TypeError('retries must be an integer')
    if retries < 0:
        raise ValueError('retries must be zero or greater')
    return retries

print(choose_retries(0, {'retries': 5}))
print(choose_retries(None, {'retries': 0}))
print(choose_retries(None, {}))
```

Command-line zero skips both fallback assignments. Configured zero skips the default assignment. The checks are unchanged, so the expected results in our table apply to this version too.

Both versions express the same policy. If you need to support older interpreters, this is the version I'd use.

## A useful operator, for the right rule

I like `??` for this job. When `None` means unspecified, it says exactly when to try the next setting. I'd use it once an application's minimum supported Python version permits it.

I wouldn't replace every `or` with it. If you want false or empty values to trigger a fallback, `or` is doing the right thing. Changing the operator changes that rule.

For our tool, though, zero must stay zero. Choose the first specified count, reject it if it's invalid, and use the default only when nothing was specified. `??` makes the selection pleasantly short without confusing it with validation.

For someone so keen on zero, I've used quite a lot of words.
