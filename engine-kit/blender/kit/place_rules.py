"""Pure rules of the newer places, written again in engine-kit/mango-world/kit/place-rules.js and held equal by one test.

No Blender here: plain numbers in, plain numbers out. A wrong value raises ValueError with words for the film's AI."""
import math


def amount(name, value):
    if not 0 <= value <= 1:
        raise ValueError(f"{name} must be from 0 to 1.")
    return value


def frac(x):
    return x - math.floor(x)


def shown_place(chosen, places):
    """Which of the film's places shows: the one kit.go chose this frame, else the first."""
    if chosen is None:
        return 0
    if not (isinstance(chosen, int) and 0 <= chosen < len(places)):
        raise ValueError("kit.go takes a place that kit.place returned.")
    return chosen


def lamp_on(t, index, busy):
    """Whether a data centre lamp is lit at t. Each lamp blinks at its own pace; busy is the share of time it is lit."""
    amount("busy", busy)
    rate = 1.5 + ((index * 53 + 7) % 41) / 41 * 2.5
    phase = ((index * 37 + 11) % 97) / 97
    return frac(t * rate + phase) < busy
