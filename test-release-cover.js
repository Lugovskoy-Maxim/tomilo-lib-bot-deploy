const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { releaseCover } = require("./release-cover");
test("missing media still permits text delivery", async () =>
  assert.equal(await releaseCover(null, "7", 1), null));
for (const [width, height, numbers, count] of [
  [720, 1020, "169", 1],
  [500, 800, "167–169", 3],
  [1024, 640, "1, 5, 6, 8, 12, 21", 6],
]) {
  test("branding preserves frame and chapter label " + numbers, async () => {
    const input = await sharp({
      create: { width, height, channels: 3, background: "#ddd" },
    })
      .jpeg()
      .toBuffer();
    const out = await releaseCover(input, numbers, count);
    const meta = await sharp(out).metadata();
    assert.deepEqual(
      [meta.width, meta.height, meta.format],
      [width, height, "jpeg"],
    );
    const raw = await sharp(out).raw().toBuffer();
    assert.ok(raw[0] > 210);
    for (const side of [0, 1]) {
      let colored = 0;
      for (let y = Math.floor(height * 0.8); y < height; y++)
        for (let x = (side * width) / 2; x < ((side + 1) * width) / 2; x++) {
          const i = (y * width + x) * 3;
          if (raw[i] > 180 && raw[i] - raw[i + 1] > 45) colored++;
        }
      assert.ok(colored > 50);
    }
  });
}
test("range summary preserves gaps and counts remaining releases", () => {
  const { layout } = require("./release-cover");
  assert.deepEqual(layout("169–245", 77), ["169–245"]);
  assert.deepEqual(layout("169–172, 175, 181–190", 15), [
    "169–172, 175,",
    "181–190",
  ]);
  assert.deepEqual(layout("169–172, 175, 177, 180, 191 (+9 глав)", 17), [
    "169–172",
    "ещё 13 глав",
  ]);
});
test("adult label and wordmark replace standard branding", async () => {
  const src = await sharp({
    create: { width: 720, height: 1020, channels: 3, background: "#232323" },
  })
    .jpeg()
    .toBuffer();
  const out = await releaseCover(src, "9", 1, true);
  const pixel = await sharp(out)
    .extract({ left: 48, top: 859, width: 1, height: 1 })
    .raw()
    .toBuffer();
  assert.ok(pixel[0] > 215 && pixel[1] < 155);
});

test('a blue anime cover gets blue accents, with an opt-out', async () => {
  const source = await sharp({create:{width:720,height:1020,channels:3,background:'#194ee1'}}).png().toBuffer();
  for (const adaptive of [true,false]) {
    const out = await releaseCover(source,'12',1,false,{anime:true,adaptive});
    const [r,,b] = await sharp(out).extract({left:80,top:980,width:1,height:1}).raw().toBuffer();
    assert.equal(b>r,adaptive);
  }
});
