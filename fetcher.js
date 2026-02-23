/**
 * Handles fetching order history from Zomato.
 * We rely on the user's active session. The extension needs host permissions for Zomato.
 */

async function fetchZomatoOrdersPage(page) {
    try {
        const response = await fetch(`https://www.zomato.com/webroutes/user/orders?page=${page}`, {
            method: 'GET',
            headers: {
                'Accept': 'application/json, text/plain, */*'
            }
        });

        if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
                throw new Error("UNAUTHORIZED");
            }
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        return data;
    } catch (e) {
        console.error('Error fetching page', page, e);
        throw e;
    }
}

function extractOrdersFromData(data) {
    // The Zomato structure typical stores orders in entities.ORDER
    if (data && data.entities && data.entities.ORDER) {
        return Object.values(data.entities.ORDER);
    }
    return [];
}

function getTotalPages(data) {
    try {
        // Just an estimation, often we can parse the total pages from sections
        if (data && data.page_data && data.page_data.sections && data.page_data.sections.SECTION_USER_ORDER_HISTORY) {
            return data.page_data.sections.SECTION_USER_ORDER_HISTORY.totalPages || null;
        }
    } catch (e) { }
    return null;
}

/**
 * Fetches all orders by paginating through Zomato's API
 * @param {Function} onProgress Returns progress info (page, totalPages, newOrdersCount)
 */
async function fetchAllZomatoOrders(onProgress) {
    let allOrders = [];
    let page = 1;
    let hasMore = true;
    let totalPages = null;

    while (hasMore) {
        try {
            const data = await fetchZomatoOrdersPage(page);

            if (page === 1) {
                totalPages = getTotalPages(data);
            }

            const ordersOnPage = extractOrdersFromData(data);

            if (ordersOnPage.length === 0) {
                hasMore = false;
                break;
            }

            allOrders = allOrders.concat(ordersOnPage);

            if (onProgress) {
                onProgress({
                    page: page,
                    totalPages: totalPages,
                    fetchedSoFar: allOrders.length
                });
            }

            // Adding a small delay to avoid rate limiting
            await new Promise(r => setTimeout(r, 600));

            // Sometimes it repeats or we exceed total pages
            if (totalPages && page >= totalPages) {
                hasMore = false;
            } else {
                page++;
            }

        } catch (e) {
            if (e.message === "UNAUTHORIZED") {
                throw new Error("Please log in to Zomato.com and try again.");
            }
            console.error("Failed fetching page", page, e);
            hasMore = false; // Stop on unexpected error, keep what we have
        }
    }

    return allOrders;
}
