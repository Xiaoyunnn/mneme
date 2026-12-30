import sharp from 'sharp'
for (const name of ['Today', 'Library', 'Phone', 'Review']) {
  const mobile = ['Phone', 'Review'].includes(name)
  let reference = sharp(
    'Mneme_Codex_Kit/design/references/Mneme_' +
      (mobile ? 'Mobile' : name === 'Today' ? 'Desktop' : name) +
      '.png',
  )
  if (mobile)
    reference = reference.extract({
      left: name === 'Phone' ? 84 : 987,
      top: 85,
      width: 780,
      height: 1688,
    })
  const width = mobile ? 360 : 700,
    height = mobile ? 779 : 467
  const panels = await Promise.all(
    [reference, sharp('screens/' + name + '.png')].map(/** @param {import('sharp').Sharp} x */ (x) => x.resize(width, height).toBuffer()),
  )
  await sharp({ create: { width: width * 2 + 8, height, channels: 3, background: '#ccd8d5' } })
    .composite(panels.map(/** @param {Buffer} input @param {number} i */ (input, i) => ({ input, left: (width + 8) * i, top: 0 })))
    .png()
    .toFile('screens/compare-' + name + '.png')
}
