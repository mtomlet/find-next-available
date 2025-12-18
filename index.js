/**
 * Find Next Available - Keep It Cut Barbershop
 *
 * Scans ALL barbers simultaneously to find the SOONEST available appointment slot
 * across all stylists at Location 5.
 *
 * Usage: POST /find-next-available
 * Body: {
 *   "service_id": "480b1fd6-1c42-4c8a-add3-a7600102a9b1",
 *   "date_start": "2025-12-12",
 *   "date_end": "2025-12-19",
 *   "location_id": "5"  // optional, defaults to 5
 * }
 *
 * Returns: Earliest available time slot with stylist info
 */

const express = require('express');
const axios = require('axios');

const app = express();
app.use(express.json());

// ==================== CONFIGURATION ====================

const CONFIG = {
  AUTH_URL: process.env.MEEVO_AUTH_URL || 'https://d18devmarketplace.meevodev.com/oauth2/token',
  API_URL: process.env.MEEVO_API_URL || 'https://d18devpub.meevodev.com/publicapi/v1',
  API_URL_V2: process.env.MEEVO_API_URL_V2 || 'https://d18devpub.meevodev.com/publicapi/v2',
  CLIENT_ID: process.env.MEEVO_CLIENT_ID || 'a7139b22-775f-4938-8ecb-54aa23a1948d',
  CLIENT_SECRET: process.env.MEEVO_CLIENT_SECRET || 'b566556f-e65d-47dd-a27d-dd1060d9fe2d',
  TENANT_ID: process.env.MEEVO_TENANT_ID || '4',
  DEFAULT_LOCATION_ID: process.env.MEEVO_DEFAULT_LOCATION_ID || '5'
};

// All stylists at Location 5
const ALL_STYLISTS = [
  { id: '93f41bbc-0f79-4ce6-9f0c-b3a401123f3d', name: 'Mark Tomlet' },
  { id: '4a12f00f-9c7a-409f-85e2-a9d20142260b', name: 'Dan Stub' },
  { id: '4e749058-da8d-498b-9ec9-a9f30167fce6', name: 'Shelly Steimann' },
  { id: '3a1b034d-4fc2-4e38-a80a-a9f301683acd', name: 'Sara Smith' },
  { id: 'de56725d-c8a6-4f86-b3de-aab600cc46d5', name: 'Terry Chan' },
  { id: '1d1e411c-8870-46d9-96f0-ac7201716703', name: 'Jack Sprat' },
  { id: 'b9331063-667a-47be-9c61-b35601298bf4', name: 'Mike Capacity' }
];

// ==================== TOKEN MANAGEMENT ====================

let cachedToken = null;
let tokenExpiry = null;

async function getMeevoToken() {
  // Return cached token if still valid (with 5 min buffer)
  if (cachedToken && tokenExpiry && Date.now() < tokenExpiry - (5 * 60 * 1000)) {
    return cachedToken;
  }

  console.log('🔄 Getting fresh Meevo OAuth2 token...');

  try {
    const response = await axios.post(CONFIG.AUTH_URL, {
      client_id: CONFIG.CLIENT_ID,
      client_secret: CONFIG.CLIENT_SECRET
    }, {
      headers: { 'Content-Type': 'application/json' }
    });

    cachedToken = response.data.access_token;
    tokenExpiry = Date.now() + (response.data.expires_in * 1000);

    console.log('✅ Token obtained');
    return cachedToken;
  } catch (error) {
    console.error('❌ Failed to get Meevo token:', error.response?.data || error.message);
    throw new Error('Failed to authenticate with Meevo');
  }
}

// ==================== MAIN ENDPOINT ====================

/**
 * Find the soonest available appointment across ALL barbers
 */
app.post('/find-next-available', async (req, res) => {
  const {
    service_id,
    date_start,
    date_end,
    specific_date,  // Optional: check just this day (e.g., "2025-12-20")
    location_id
  } = req.body;

  const locationId = location_id || CONFIG.DEFAULT_LOCATION_ID;

  // Validate required fields - only service_id is required from Retell
  if (!service_id) {
    return res.json({
      success: false,
      error: 'Missing required field: service_id'
    });
  }

  // Smart date defaults: if specific_date provided, use just that day
  // Otherwise default to next 3 days from today
  let startDate, endDate;
  if (specific_date) {
    startDate = specific_date;
    endDate = specific_date;
  } else if (date_start && date_end) {
    startDate = date_start;
    endDate = date_end;
  } else {
    // Default: today + 3 days
    const today = new Date();
    const threeDaysLater = new Date();
    threeDaysLater.setDate(today.getDate() + 3);
    startDate = today.toISOString().split('T')[0];
    endDate = threeDaysLater.toISOString().split('T')[0];
  }

  console.log(`🔍 Scanning all ${ALL_STYLISTS.length} barbers for earliest availability...`);
  console.log(`📅 Date range: ${startDate} to ${endDate}`);
  console.log(`💇 Service: ${service_id}`);

  try {
    const token = await getMeevoToken();

    // Create scan requests for ALL stylists in parallel using v2 API
    const scanPromises = ALL_STYLISTS.map(async (stylist) => {
      const scanRequest = {
        LocationId: parseInt(locationId),
        TenantId: parseInt(CONFIG.TENANT_ID),
        ScanDateType: 1,
        StartDate: startDate,
        EndDate: endDate,
        ScanTimeType: 1,
        StartTime: '00:00',
        EndTime: '23:59',
        ScanServices: [{
          ServiceId: service_id,
          EmployeeIds: [stylist.id]  // v2 uses EmployeeIds array
        }]
      };

      try {
        const response = await axios.post(
          `${CONFIG.API_URL_V2}/scan/openings?TenantId=${CONFIG.TENANT_ID}&LocationId=${locationId}`,
          scanRequest,
          {
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            }
          }
        );

        // v2 returns data in different format - extract service openings
        const rawData = response.data?.data || [];
        const openings = rawData.flatMap(item =>
          (item.serviceOpenings || []).map(slot => ({
            startTime: slot.startTime,
            endTime: slot.endTime,
            date: slot.date,
            employee_id: stylist.id,
            employee_name: stylist.name,
            serviceId: slot.serviceId,
            serviceName: slot.serviceName,
            price: slot.employeePrice
          }))
        );

        return openings;

      } catch (error) {
        console.error(`⚠️ Error scanning ${stylist.name}:`, error.response?.data?.error?.message || error.message);
        return []; // Return empty array on error, don't fail entire request
      }
    });

    // Wait for all scans to complete
    const allResults = await Promise.all(scanPromises);

    // Flatten all openings into single array
    const allOpenings = allResults.flat();

    if (allOpenings.length === 0) {
      return res.json({
        success: true,
        found: false,
        message: 'No availability found across any barbers in the date range',
        date_range: { start: startDate, end: endDate },
        barbers_scanned: ALL_STYLISTS.length
      });
    }

    // Sort by start time to find earliest
    allOpenings.sort((a, b) => new Date(a.startTime) - new Date(b.startTime));

    // Get the earliest slot
    const earliest = allOpenings[0];

    console.log(`✅ Found ${allOpenings.length} total openings across all barbers`);
    console.log(`⏰ Earliest: ${earliest.startTime} with ${earliest.employee_name}`);

    return res.json({
      success: true,
      found: true,
      earliest_slot: {
        datetime: earliest.startTime,
        end_time: earliest.endTime,
        employee_id: earliest.employee_id,
        employee_name: earliest.employee_name,
        service_id: service_id
      },
      total_openings_found: allOpenings.length,
      barbers_scanned: ALL_STYLISTS.length,
      all_openings: allOpenings.slice(0, 20), // Return first 20 slots
      message: `Next available: ${earliest.startTime} with ${earliest.employee_name}`
    });

  } catch (error) {
    console.error('❌ Error finding availability:', error);
    return res.json({
      success: false,
      error: error.message || 'Failed to scan availability',
      details: error.response?.data
    });
  }
});

// ==================== HEALTH CHECK ====================

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Find Next Available',
    stylists_count: ALL_STYLISTS.length,
    location: CONFIG.DEFAULT_LOCATION_ID,
    timestamp: new Date().toISOString()
  });
});

// ==================== START SERVER ====================

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n✅ Find Next Available - Keep It Cut`);
  console.log(`🚀 Listening on port ${PORT}`);
  console.log(`💇 Scanning ${ALL_STYLISTS.length} barbers at Location ${CONFIG.DEFAULT_LOCATION_ID}`);
  console.log(`📍 Health check: http://localhost:${PORT}/health\n`);
});
