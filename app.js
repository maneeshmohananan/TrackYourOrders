// Main application logic

let allExtractedOrders = [];
let chartInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
    // 1. Check local storage first to prevent refetching unnecessarily
    chrome.storage.local.get(['zomatoOrders', 'lastFetchDate'], async (result) => {
        if (result.zomatoOrders && result.zomatoOrders.length > 0) {
            const lastFetch = new Date(result.lastFetchDate);
            const now = new Date();
            const diffHours = Math.abs(now - lastFetch) / 36e5;

            // If data is less than 12 hours old, use it.
            if (diffHours < 12 && result.zomatoOrders[0] && !isNaN(result.zomatoOrders[0].year)) {
                allExtractedOrders = result.zomatoOrders;
                hideLoading();
                initializeDashboard();
                return;
            }
        }

        // 2. Fetch data from Zomato
        await startFetching();
    });

    document.getElementById('year-filter').addEventListener('change', (e) => {
        updateDashboardWithFilter(e.target.value);
    });
});

async function startFetching() {
    const loadingMsg = document.getElementById('loading-msg');
    const loadingSubmsg = document.getElementById('loading-submsg');
    const progressBar = document.getElementById('sync-progress');
    const syncStatus = document.getElementById('sync-status');
    const syncText = document.getElementById('sync-text');

    try {
        const ordersData = await fetchAllZomatoOrders((progress) => {
            let percentage = 10;
            if (progress.totalPages) {
                percentage = Math.min(100, (progress.page / progress.totalPages) * 100);
            } else {
                percentage = Math.min(95, progress.page * 5); // Fallback progress
            }
            progressBar.style.width = percentage + '%';
            loadingSubmsg.innerText = `Fetched ${progress.fetchedSoFar} orders... (Page ${progress.page})`;
            syncText.innerText = "Syncing orders...";
        });

        if (ordersData.length === 0) {
            throw new Error("No orders found or not logged in.");
        }

        progressBar.style.width = '100%';
        syncText.innerText = "Processing...";

        // Parse raw orders into our standardized format
        allExtractedOrders = ordersData.map(parseOrder);

        // Filter out completely invalid parses
        allExtractedOrders = allExtractedOrders.filter(o => o !== null);

        // Cache data
        chrome.storage.local.set({
            zomatoOrders: allExtractedOrders,
            lastFetchDate: new Date().toISOString()
        });

        setTimeout(() => {
            hideLoading();
            initializeDashboard();
        }, 800);

    } catch (e) {
        console.error(e);
        document.querySelector('.spinner').style.display = 'none';
        loadingMsg.innerText = "Error Fetching Data";
        loadingMsg.style.color = "var(--brand-red)";
        loadingSubmsg.innerText = e.message;
        syncStatus.classList.add('error');
        syncText.innerText = "Sync failed";
        document.querySelector('.pulse').style.display = 'none';

        // Add a "Proceed with Dummy Data" button for testing purposes if wanted
        const dummyBtn = document.createElement('button');
        dummyBtn.innerText = "View Demo Dashboard";
        dummyBtn.style.marginTop = "20px";
        dummyBtn.style.padding = "10px 20px";
        dummyBtn.style.background = "var(--border-color)";
        dummyBtn.style.color = "white";
        dummyBtn.style.border = "none";
        dummyBtn.style.borderRadius = "8px";
        dummyBtn.style.cursor = "pointer";
        dummyBtn.onclick = () => {
            allExtractedOrders = getDummyData();
            hideLoading();
            initializeDashboard();
        };
        document.getElementById('loading-overlay').appendChild(dummyBtn);
    }
}

function parseOrder(rawOrder) {
    try {
        // Handle basic cost parsing. Often looks like "&#8377; 1,200" or "₹ 1,200"
        let costStr = rawOrder.totalCost || "0";
        if (typeof costStr === 'string') {
            costStr = costStr.replace(/&#8377;/g, ''); // Remove rupee entity first
            costStr = costStr.replace(/[^\d.]/g, ''); // Remove non-numeric except dot
        }
        const cost = parseFloat(costStr) || 0;

        // Parse date. Sometimes "orderDate" (e.g. "Oct 12, 2023") or epoch "orderTime"
        let timestamp = null;
        if (rawOrder.orderDate) {
            let cleanedDate = typeof rawOrder.orderDate === 'string'
                ? rawOrder.orderDate.replace(' at ', ' ')
                : rawOrder.orderDate;
            timestamp = new Date(cleanedDate).getTime();
        }

        if (!timestamp || isNaN(timestamp)) {
            timestamp = rawOrder.orderTime ? new Date(rawOrder.orderTime).getTime() : Date.now();
            if (isNaN(timestamp)) timestamp = Date.now();
        }

        const dateObj = new Date(timestamp);

        // Get restaurant name
        let restName = "Unknown";
        if (rawOrder.restaurant && rawOrder.restaurant.name) {
            restName = rawOrder.restaurant.name;
        } else if (rawOrder.resInfo && rawOrder.resInfo.name) {
            restName = rawOrder.resInfo.name;
        }

        return {
            id: rawOrder.orderId,
            cost: cost,
            timestamp: timestamp,
            year: dateObj.getFullYear(),
            month: dateObj.getMonth(), // 0-11
            restName: restName
        };
    } catch (e) {
        console.warn('Failed to parse order', rawOrder);
        return null;
    }
}

function hideLoading() {
    document.getElementById('loading-overlay').classList.add('hidden');
    document.getElementById('dashboard-content').classList.remove('hidden');
    document.getElementById('sync-text').innerText = "Synced successfully";
    document.querySelector('.pulse').style.display = 'none';
    document.getElementById('sync-status').style.backgroundColor = 'rgba(46, 204, 113, 0.1)';
    document.getElementById('sync-status').style.color = 'var(--success)';
}

function initializeDashboard() {
    // Populate years filter
    const years = [...new Set(allExtractedOrders.map(o => o.year))].sort((a, b) => b - a);
    const yearFilter = document.getElementById('year-filter');

    // Clear existing dynamic options (keep "All Time")
    while (yearFilter.options.length > 1) {
        yearFilter.remove(1);
    }

    years.forEach(year => {
        const option = document.createElement('option');
        option.value = year;
        option.text = year;
        yearFilter.appendChild(option);
    });

    updateDashboardWithFilter('all');
}

function updateDashboardWithFilter(year) {
    let filtered = allExtractedOrders;
    if (year !== 'all') {
        const y = parseInt(year);
        filtered = allExtractedOrders.filter(o => o.year === y);
    }

    // Calculate basics
    const totalSpent = filtered.reduce((sum, o) => sum + o.cost, 0);
    const totalOrders = filtered.length;
    const avgOrderValue = totalOrders > 0 ? (totalSpent / totalOrders) : 0;

    // Formatting currency (Indian Rupee)
    const formatter = new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
        minimumFractionDigits: 0
    });

    // Start count up animation for numbers
    animateValue("total-spent", 0, totalSpent, 1000, formatter);
    animateValue("total-orders", 0, totalOrders, 1000, (val) => val);
    animateValue("avg-order-value", 0, avgOrderValue, 1000, formatter);

    renderChart(filtered);
    renderTopRestaurants(filtered, formatter);
}

function renderChart(orders) {
    const ctx = document.getElementById('monthly-chart').getContext('2d');

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlySpending = new Array(12).fill(0);

    orders.forEach(o => {
        if (o.month >= 0 && o.month <= 11) {
            monthlySpending[o.month] += o.cost;
        }
    });

    if (chartInstance) {
        chartInstance.destroy();
    }

    Chart.defaults.color = '#A0A0A0';
    Chart.defaults.font.family = "'Outfit', sans-serif";

    chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: monthNames,
            datasets: [{
                label: 'Spent (₹)',
                data: monthlySpending,
                backgroundColor: 'rgba(226, 55, 68, 0.7)',
                hoverBackgroundColor: 'rgba(226, 55, 68, 1)',
                borderRadius: 6,
                borderSkipped: false,
                barThickness: 'flex'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: {
                duration: 1500,
                easing: 'easeOutQuart'
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(20,20,20,0.9)',
                    titleColor: '#fff',
                    bodyColor: '#fff',
                    padding: 12,
                    cornerRadius: 8,
                    displayColors: false,
                    callbacks: {
                        label: function (context) {
                            return '₹' + context.parsed.y.toLocaleString('en-IN');
                        }
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    grid: {
                        color: 'rgba(255, 255, 255, 0.05)',
                        drawBorder: false
                    },
                    ticks: {
                        callback: function (value) {
                            return '₹' + value;
                        }
                    }
                },
                x: {
                    grid: {
                        display: false,
                        drawBorder: false
                    }
                }
            }
        }
    });
}

function renderTopRestaurants(orders, formatter) {
    const list = document.getElementById('top-restaurants-list');
    list.innerHTML = '';

    const restMap = {};
    orders.forEach(o => {
        if (!restMap[o.restName]) {
            restMap[o.restName] = { name: o.restName, spend: 0, count: 0 };
        }
        restMap[o.restName].spend += o.cost;
        restMap[o.restName].count += 1;
    });

    const sorted = Object.values(restMap).sort((a, b) => b.spend - a.spend).slice(0, 10);

    if (sorted.length === 0) {
        list.innerHTML = '<li class="restaurant-item"><div class="rest-name text-secondary">No data available</div></li>';
        return;
    }

    sorted.forEach((rest, index) => {
        const li = document.createElement('li');
        li.className = 'restaurant-item';

        li.innerHTML = `
            <div class="rest-info">
                <div class="rank">${index + 1}</div>
                <div>
                    <div class="rest-name">${rest.name}</div>
                    <div class="rest-orders">${rest.count} orders</div>
                </div>
            </div>
            <div class="rest-spend">${formatter.format(rest.spend)}</div>
        `;

        list.appendChild(li);

        // Staggered animation
        li.style.opacity = '0';
        li.style.transform = 'translateX(20px)';
        li.style.transition = 'all 0.4s ease';

        setTimeout(() => {
            li.style.opacity = '1';
            li.style.transform = 'translateX(0)';
        }, 100 * (index + 1));
    });
}

// Helper: Animate numbers counting up
function animateValue(id, start, end, duration, formatter) {
    const obj = document.getElementById(id);
    let startTimestamp = null;
    const step = (timestamp) => {
        if (!startTimestamp) startTimestamp = timestamp;
        const progress = Math.min((timestamp - startTimestamp) / duration, 1);

        const currentVal = Math.floor(progress * (end - start) + start);
        obj.innerHTML = typeof formatter === 'function' ? formatter(currentVal) : currentVal;

        if (progress < 1) {
            window.requestAnimationFrame(step);
        } else {
            // Ensure exact final value
            obj.innerHTML = typeof formatter === 'function' ? formatter(end) : end;
        }
    };
    window.requestAnimationFrame(step);
}

// Helper: Generate dummy data for demo purposes when not logged in
function getDummyData() {
    const dummy = [];
    const rests = ["Truffles", "Meghana Foods", "Empire Restaurant", "Leon's Burgers", "KFC", "Domino's Pizza", "Oven Story", "A2B", "Barbeque Nation", "McDonald's"];

    const now = new Date();
    for (let i = 0; i < 250; i++) {
        const daysAgo = Math.floor(Math.random() * 700);
        const date = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);

        dummy.push({
            id: 100000 + i,
            cost: Math.floor(Math.random() * 800) + 200, // 200 to 1000
            timestamp: date.getTime(),
            year: date.getFullYear(),
            month: date.getMonth(),
            restName: rests[Math.floor(Math.random() * rests.length)]
        });
    }
    return dummy;
}
