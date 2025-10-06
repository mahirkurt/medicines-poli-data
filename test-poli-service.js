const axios = require('axios');

const BASE_URL = 'http://localhost:3050';

async function testPoliService() {
    console.log('🧪 Testing POLI Data Service\n');
    console.log('=' . repeat(50));

    const tests = [
        {
            name: 'Health Check',
            endpoint: '/health',
            method: 'GET'
        },
        {
            name: 'Service Info',
            endpoint: '/',
            method: 'GET'
        },
        {
            name: 'Database Statistics',
            endpoint: '/api/stats',
            method: 'GET'
        },
        {
            name: 'List Drugs (Page 1)',
            endpoint: '/api/drugs?page=1&limit=10',
            method: 'GET'
        },
        {
            name: 'Search Drugs - ESCITALOPRAM',
            endpoint: '/api/drugs/search?q=escitalopram',
            method: 'GET'
        },
        {
            name: 'Get Drugs by Market - TURK',
            endpoint: '/api/drugs/by-market/TURK',
            method: 'GET'
        },
        {
            name: 'Get Drugs by ATC Code - N06AB10',
            endpoint: '/api/drugs/by-atc/N06AB10',
            method: 'GET'
        },
        {
            name: 'Get Company Portfolio - Pfizer',
            endpoint: '/api/drugs/by-company/Pfizer',
            method: 'GET'
        },
        {
            name: 'Cross-Market Analysis - ESCITALOPRAM',
            endpoint: '/api/analysis/cross-market/ESCITALOPRAM',
            method: 'GET'
        },
        {
            name: 'Price Comparison - ESCITALOPRAM',
            endpoint: '/api/analysis/price-comparison?genericName=escitalopram',
            method: 'GET'
        },
        {
            name: 'List Top Companies',
            endpoint: '/api/companies',
            method: 'GET'
        }
    ];

    let passedTests = 0;
    let failedTests = 0;

    for (const test of tests) {
        try {
            const response = await axios({
                method: test.method,
                url: BASE_URL + test.endpoint
            });

            console.log(`✅ ${test.name}`);
            console.log(`   Endpoint: ${test.endpoint}`);
            console.log(`   Status: ${response.status}`);

            // Show sample data based on test type
            if (test.name === 'Database Statistics') {
                console.log(`   Total Drugs: ${response.data.totalDrugs}`);
                console.log(`   Markets: ${Object.keys(response.data.marketBreakdown).join(', ')}`);
                console.log(`   Market Distribution:`, response.data.marketBreakdown);
            } else if (test.name.includes('Search')) {
                console.log(`   Results Found: ${response.data.count || response.data.results?.length || 0}`);
            } else if (test.name.includes('Cross-Market')) {
                if (response.data.priceAnalysis) {
                    console.log(`   Markets: ${response.data.marketPresence.join(', ')}`);
                    console.log(`   Price Range: €${response.data.priceAnalysis.min.toFixed(2)} - €${response.data.priceAnalysis.max.toFixed(2)}`);
                }
            } else if (test.name.includes('Company Portfolio')) {
                console.log(`   Total Products: ${response.data.totalProducts}`);
                console.log(`   Markets: ${response.data.markets?.join(', ')}`);
            } else if (test.name.includes('Price Comparison')) {
                console.log(`   Markets Compared: ${response.data.markets?.join(', ')}`);
            }

            passedTests++;
        } catch (error) {
            console.log(`❌ ${test.name}`);
            console.log(`   Endpoint: ${test.endpoint}`);
            console.log(`   Error: ${error.message}`);
            failedTests++;
        }

        console.log();
    }

    console.log('=' . repeat(50));
    console.log('\n📊 Test Summary:');
    console.log(`   ✅ Passed: ${passedTests}`);
    console.log(`   ❌ Failed: ${failedTests}`);
    console.log(`   Total: ${tests.length}`);

    // Sample data analysis
    console.log('\n🔍 Sample Analysis:');

    try {
        // Get a specific drug example
        const turkDrugs = await axios.get(BASE_URL + '/api/drugs/by-market/TURK');
        if (turkDrugs.data.drugs && turkDrugs.data.drugs.length > 0) {
            const sampleDrug = turkDrugs.data.drugs[0];
            console.log('\n📦 Sample Drug from Turkey:');
            console.log(`   Brand: ${sampleDrug.brandName}`);
            console.log(`   Generic: ${sampleDrug.genericName}`);
            console.log(`   Company: ${sampleDrug.company}`);
            console.log(`   ATC Code: ${sampleDrug.atcCode}`);
            console.log(`   Price EUR: €${sampleDrug.pricing?.priceEUR || 'N/A'}`);
        }

        // Top companies
        const companies = await axios.get(BASE_URL + '/api/companies');
        console.log('\n🏢 Top 5 Companies by Product Count:');
        companies.data.companies.slice(0, 5).forEach((company, i) => {
            console.log(`   ${i + 1}. ${company.name}: ${company.productCount} products`);
        });

    } catch (error) {
        console.log('Error getting sample data:', error.message);
    }

    console.log('\n✨ POLI Service Test Complete!');
}

// Run tests
testPoliService().catch(error => {
    console.error('Test suite failed:', error.message);
    process.exit(1);
});