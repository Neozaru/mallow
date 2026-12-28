import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, type Page, type TestInfo } from '@playwright/test'

/**
 * Turns what shots.spec.ts saved for both sides into the pairs of the PR comment, in changed/. For <id> =
 * <page>-<device>, in before/ and after/:
 * - <id>.png:        what decides. A page without its menu, full length; a dialog without the page behind it.
 * - <id>-menu.png:   the menu alone (pages only).
 * - <id>-screen.png: the screen with the dialog open (dialogs only).
 */
const CONTEXT = 100 // px kept above the first change when the image has to start further down

const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`
const read = (file: string) => existsSync(file) ? readFileSync(file) : undefined

/** The first and last rows of Playwright's diff image with a differing pixel (red; anti-aliasing is yellow). */
function changedRows(page: Page, diff: Buffer) {
  return page.evaluate(async url => {
    const image = new Image()
    image.src = url
    await image.decode()
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, image.width, image.height)
    let first = -1
    let last = -1
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== 255 || data[i + 1] !== 0 || data[i + 2] !== 0) continue
      last = Math.floor(i / 4 / image.width)
      if (first < 0) first = last
    }
    return { first: Math.max(first, 0), last: Math.max(last, 0), height: image.height }
  }, dataUrl(diff))
}

/**
 * null when after/<file> looks like before/<file>. The same page isn't always rendered to the same bytes
 * (anti-aliasing, a few pixels of rounded corners): colors this close count as equal. Playwright's default, 0.2, would
 * also hide a change of shade.
 */
async function difference(page: Page, testInfo: TestInfo, dir: string, file: string) {
  try {
    expect(readFileSync(`${dir}after/${file}`)).toMatchSnapshot(file, { threshold: 0.02 }) // against before/<file>
    return null
  } catch (error) {
    const diff = testInfo.attachments.find(a => a.name === file.replace('.png', '-diff.png'))
    if (!diff?.path) throw error
    return changedRows(page, readFileSync(diff.path))
  }
}

/** The screen when the page is scrolled to `top`: the menu stays at the bottom left (a sidebar is as high as the screen). */
async function screenAt(page: Page, content: Buffer, menu: Buffer | undefined, top: number, height: number) {
  const url = await page.evaluate(async ({ contentUrl, menuUrl, top, height }) => {
    const load = async (src: string) => {
      const image = new Image()
      image.src = src
      await image.decode()
      return image
    }
    const content = await load(contentUrl)
    const canvas = document.createElement('canvas')
    canvas.width = content.width
    canvas.height = height
    const context = canvas.getContext('2d')!
    context.drawImage(content, 0, -top)
    if (menuUrl) {
      const menu = await load(menuUrl)
      context.drawImage(menu, 0, height - menu.height)
    }
    return canvas.toDataURL('image/png')
  }, { contentUrl: dataUrl(content), menuUrl: menu && dataUrl(menu), top, height })
  return Buffer.from(url.split(',')[1], 'base64')
}

/** `names`: the shots, in the order of the list. The menu's pair comes from the first page where the menu differs. */
export async function compareShots(page: Page, testInfo: TestInfo, dir: string, device: string, names: string[]) {
  const screen = page.viewportSize()!
  mkdirSync(`${dir}changed`, { recursive: true })
  let menuShown = false

  for (const name of names) {
    const id = `${name}-${device}`
    if (!existsSync(`${dir}before/${id}.png`) || !existsSync(`${dir}after/${id}.png`)) continue
    const dialogScreen = (side: string) => read(`${dir}${side}/${id}-screen.png`)
    const menu = (side: string) => read(`${dir}${side}/${id}-menu.png`)
    const isDialog = !!(dialogScreen('before') || dialogScreen('after'))

    const post = async (pair: string, top: number) => {
      for (const side of ['before', 'after']) {
        const image = dialogScreen(side)
          ?? await screenAt(page, readFileSync(`${dir}${side}/${id}.png`), menu(side), top, screen.height)
        writeFileSync(`${dir}changed/${pair}-${side}.png`, image)
      }
      console.log(`Differs: ${pair}`)
    }

    if (!menuShown && !isDialog) {
      const [before, after] = [menu('before'), menu('after')]
      if (!before !== !after || (after && await difference(page, testInfo, dir, `${id}-menu.png`))) {
        await post(`menu-${device}`, 0)
        menuShown = true
      }
    }

    const rows = await difference(page, testInfo, dir, `${id}.png`)
    if (!rows) continue
    if (isDialog) {
      await post(id, 0)
      continue
    }
    // A bar across the bottom of the screen (phone) hides what is under it.
    const bar = menu('after') ?? menu('before')
    const barHeight = bar && bar.readUInt32BE(16) >= screen.width ? bar.readUInt32BE(20) : 0 // PNG header: width, height
    const visible = screen.height - barHeight
    const top = rows.last < visible ? 0 : Math.max(0, Math.min(rows.first - CONTEXT, rows.height - screen.height))
    await post(id, top)
    // Only says that there is one: ui-shots-comment.sh adds the note.
    if (rows.last >= top + visible && top + screen.height < rows.height) writeFileSync(`${dir}changed/${id}-more`, 'more\n')
  }
}
