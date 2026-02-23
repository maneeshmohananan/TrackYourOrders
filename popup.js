document.addEventListener('DOMContentLoaded', () => {
    const openBtn = document.getElementById('open-dashboard');
    if (openBtn) {
        openBtn.addEventListener('click', () => {
            const dashboardUrl = chrome.runtime.getURL("dashboard.html");
            chrome.tabs.create({ url: dashboardUrl });
        });
    }
});
