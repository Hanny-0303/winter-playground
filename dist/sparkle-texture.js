const SIZE = 40;
const CENTER = SIZE / 2;

export function makeSparkleTextures() {
  return Array.from({ length: 3 }, (_, style) => {
    const texture = document.createElement('canvas');
    texture.width = texture.height = SIZE;
    const ctx = texture.getContext('2d');
    const glow = ctx.createRadialGradient(CENTER, CENTER, 0, CENTER, CENTER, CENTER);
    glow.addColorStop(0, style === 0 ? '#ffda92' : '#fff8df');
    glow.addColorStop(.31, style === 0 ? '#d9933b88' : '#ebb25270');
    glow.addColorStop(1, '#d9953c00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, SIZE, SIZE);

    if (style === 2) {
      ctx.beginPath();
      ctx.moveTo(CENTER, 2);
      ctx.quadraticCurveTo(23, 17, 36, CENTER);
      ctx.quadraticCurveTo(23, 23, CENTER, 38);
      ctx.quadraticCurveTo(17, 23, 4, CENTER);
      ctx.quadraticCurveTo(17, 17, CENTER, 2);
      ctx.fillStyle = '#fff8de';
      ctx.fill();
      ctx.strokeStyle = '#cb8e3d9c';
      ctx.lineWidth = .9;
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(CENTER, CENTER, style === 0 ? 5.9 : 7.2, 0, Math.PI * 2);
      ctx.fillStyle = style === 0 ? '#efae52' : '#fff7d9';
      ctx.fill();
      ctx.strokeStyle = style === 0 ? '#b27137b8' : '#d1903bb0';
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }
    return texture;
  });
}
