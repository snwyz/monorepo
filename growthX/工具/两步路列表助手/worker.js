chrome.action.onClicked.addListener(async tab => {
  const url = chrome.runtime.getURL('panel.html?tab=' + tab.id);
  const existing = (await chrome.tabs.query({})).find(item => item.url === url);
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.windows.create({ type: 'popup', url, width: 480, height: 810 });
});
