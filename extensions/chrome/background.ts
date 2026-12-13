/**
 * ForgeStudio Companion MV3 Background Service Worker.
 * Strictly least-privilege (`contextMenus`, `downloads`, `storage` — zero `activeTab` or `<all_urls>`).
 * Performs ZERO remote image fetches or background network calls.
 */
declare const chrome: {
  runtime: { onInstalled: { addListener: (cb: () => void) => void } }
  contextMenus: {
    removeAll: (cb?: () => void) => void
    create: (props: { id: string; title: string; contexts: string[] }) => void
    onClicked: {
      addListener: (cb: (info: { menuItemId: string }) => void) => void
    }
  }
  tabs: { create: (props: { url: string }) => void }
  storage: { local: { set: (obj: Record<string, unknown>) => Promise<void> } }
  action?: {
    openPopup?: () => Promise<void>
    setBadgeText?: (details: { text: string }) => Promise<void>
  }
}

const MENU_OPEN = 'forgestudio-open-web'
const MENU_CLEAN = 'forgestudio-clean-local'

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_CLEAN,
      title: 'Clean visible mark locally in ForgeStudio Extension',
      contexts: ['image'],
    })
    chrome.contextMenus.create({
      id: MENU_OPEN,
      title: 'Open in ForgeStudio (studio.forgegrowai.com)',
      contexts: ['page', 'image'],
    })
  })
})

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === MENU_OPEN) {
    chrome.tabs.create({ url: 'https://studio.forgegrowai.com/' })
    return
  }
  if (info.menuItemId === MENU_CLEAN) {
    void chrome.storage.local.set({
      pendingContextHint: { recordedAt: Date.now() },
    })
    void chrome.action?.openPopup?.().catch(() => {
      void chrome.action?.setBadgeText?.({ text: '1' })
    })
  }
})
