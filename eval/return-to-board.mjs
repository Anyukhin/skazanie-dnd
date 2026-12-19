export async function returnToBoard(page) {
  await page.click('.open-world-party .world-more-button')
  await page.waitForSelector('.world-board-return:enabled')
  await page.click('.world-board-return')
  await page.waitFor(() => !document.querySelector('.open-world-party'), { label:'Игровая доска после сохранения пути', timeoutMs: 35000 })
}
