"""Loudness of short sounds, after ITU-R BS.1770 (the measure of EBU R128).

Short sound effects are too short for integrated loudness. The tools use the maximum momentary
loudness: the loudest 400 ms window (100 ms steps) of the K-weighted signal. A sound shorter than
400 ms counts as one window padded with silence.
"""

import numpy as np
from scipy.signal import lfilter

RATE = 48000
# K-weighting filter for 48 kHz (BS.1770-4, table 1 and table 2).
SHELF_B = [1.53512485958697, -2.69169618940638, 1.19839281085285]
SHELF_A = [1.0, -1.69065929318241, 0.73248077421585]
HIGHPASS_B = [1.0, -2.0, 1.0]
HIGHPASS_A = [1.0, -1.99004745483398, 0.99007225036621]


def max_momentary_lufs(samples):
    """Maximum momentary loudness in LUFS of mono float samples at 48 kHz."""
    k = lfilter(HIGHPASS_B, HIGHPASS_A, lfilter(SHELF_B, SHELF_A, samples.astype(np.float64)))
    window, hop = int(0.4 * RATE), int(0.1 * RATE)
    if k.size < window:
        k = np.pad(k, (0, window - k.size))
    power = np.concatenate([[0.0], np.cumsum(k * k)])
    starts = np.arange(0, k.size - window + 1, hop)
    mean_square = (power[starts + window] - power[starts]) / window
    return float(-0.691 + 10 * np.log10(mean_square.max() + 1e-20))


def peak_db(samples):
    return float(20 * np.log10(np.abs(samples).max() + 1e-12))
