"""Makes a tileable film grain texture (grey, mean 128) for the menu screens.

Film grain is many small silver clumps of random size. The tool adds two layers of random noise, each blurred
to a clump size, and blurs in the frequency domain, so the texture tiles without a seam.

Use: python3 -I tools/textures/grain.py <out.png> [size] [seed]
"""

import sys

import numpy as np
from PIL import Image

# Clump sizes (blur sigma in pixels) and their weights: fine grain, plus a few larger clumps.
LAYERS = ((0.55, 1.0), (1.3, 0.55))
# The standard deviation of the result, in 8-bit steps. The CSS opacity sets the final strength.
SPREAD = 38.0


def periodic_blur(noise: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur with wrap at the edges (frequency domain), so the tile stays seamless."""
    size = noise.shape[0]
    frequency = np.fft.fftfreq(size)
    fx, fy = np.meshgrid(frequency, frequency)
    kernel = np.exp(-2.0 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))
    return np.real(np.fft.ifft2(np.fft.fft2(noise) * kernel))


def grain(size: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    total = np.zeros((size, size))
    for sigma, weight in LAYERS:
        layer = periodic_blur(rng.standard_normal((size, size)), sigma)
        total += weight * layer / layer.std()
    total /= total.std()
    # Real grain has soft extremes: a tanh curve keeps single pixels from turning pure black or white.
    total = np.tanh(total * 0.8) / np.tanh(0.8)
    total = total / total.std() * SPREAD + 128.0
    return np.clip(np.round(total), 0, 255).astype(np.uint8)


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    out = sys.argv[1]
    size = int(sys.argv[2]) if len(sys.argv) > 2 else 512
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1927
    image = grain(size, seed)
    Image.fromarray(image, "L").save(out, optimize=True)
    print(f"{out}: {size} x {size}, mean {image.mean():.1f}, spread {image.std():.1f}")


if __name__ == "__main__":
    main()
