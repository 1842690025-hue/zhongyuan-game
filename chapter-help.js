'use strict';

// Rasterize the actual letters once; the dissolve uses their white pixels as dust.
function createChapterLabel(text) {
  const image = document.createElement('canvas');
  const brush = image.getContext('2d', {willReadFrequently: true});
  const font = '400 28px "Songti SC", "STSong", "Noto Serif CJK SC", serif';
  brush.font = font;
  image.width = Math.ceil(brush.measureText(text).width) + 12;
  image.height = 54;
  brush.font = font;
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';
  brush.fillStyle = '#ffffff';
  brush.fillText(text, image.width / 2, image.height / 2);
  const pixels = brush.getImageData(0, 0, image.width, image.height).data;
  const dust = [];
  const noise = (x, y, seed) => {
    const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return value - Math.floor(value);
  };
  for (let y = 0; y < image.height; y += 2) {
    for (let x = 0; x < image.width; x += 2) {
      const alpha = pixels[(y * image.width + x) * 4 + 3] / 255;
      if (alpha < .10) continue;
      dust.push({
        x, y, alpha,
        release: (image.width - x) / image.width * .64,
        life: .22 + noise(x, y, 1) * .12,
        vx: 42 + noise(x, y, 2) * 110,
        vy: (noise(x, y, 3) - .5) * 30,
        size: .6 + noise(x, y, 4) * 1.0,
        sway: noise(x, y, 5) * Math.PI * 2,
      });
    }
  }
  return {image, dust};
}

function paintChapterLabel(context, label, card, time, width, height) {
  if (time < card.start || time >= card.end) return;
  const x = (width - label.image.width) / 2;
  const y = height * .625;
  const fadeIn = Math.max(0, Math.min(1, (time - card.start) / 1.45));
  context.save();
  context.globalAlpha = fadeIn;
  if (time < card.dissolve) {
    context.drawImage(label.image, x, y);
  } else {
    const duration = card.end - card.dissolve;
    const progress = (time - card.dissolve) / duration;
    const remaining = Math.max(0, label.image.width * (1 - progress / .64));
    // The source titles disintegrate from right to left and drift to the right.
    if (remaining > 0) {
      context.drawImage(label.image, 0, 0, remaining, label.image.height,
        x, y, remaining, label.image.height);
    }
    context.fillStyle = '#ffffff';
    for (const particle of label.dust) {
      const age = progress - particle.release;
      if (age < 0 || age >= particle.life) continue;
      const elapsed = age * duration;
      const life = age / particle.life;
      context.globalAlpha = particle.alpha * Math.pow(1 - life, 1.5);
      const px = x + particle.x + particle.vx * elapsed;
      const py = y + particle.y + particle.vy * elapsed
        + Math.sin(particle.sway + life * 5) * life * 3;
      context.fillRect(px, py, particle.size, particle.size);
    }
  }
  context.restore();
}
