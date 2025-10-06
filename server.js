const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const PoliDataProcessor = require('./process-poli-data');

const app = express();
const PORT = process.env.PORT || 3050;

// Middleware
app.use(cors());
app.use(express.json());

// Global data store
let poliData = null;
let processor = null;

// Initialize data on startup
async function initializeData() {
    console.log('🚀 Initializing POLI Data Service...');

    processor = new PoliDataProcessor();

    // Check if processed data exists
    const processedDataPath = path.join(__dirname, 'processed-poli-data.json');

    if (fs.existsSync(processedDataPath)) {
        console.log('📂 Loading existing processed data...');
        const data = JSON.parse(fs.readFileSync(processedDataPath, 'utf8'));
        poliData = data;

        // Rebuild indices
        processor.processedData = data.drugs;
        processor.buildIndices(data.drugs);

        console.log(`✅ Loaded ${data.drugs.length} drugs from cache`);
    } else {
        console.log('🔄 Processing raw POLI data...');
        await processor.processAllMarkets();
        await processor.saveProcessedData();

        const data = JSON.parse(fs.readFileSync(processedDataPath, 'utf8'));
        poliData = data;
        console.log(`✅ Processed and loaded ${data.drugs.length} drugs`);
    }
}

// Routes

// Health check
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        service: 'POLI Data Service',
        version: '1.0.0',
        dataLoaded: poliData !== null,
        totalDrugs: poliData?.drugs?.length || 0,
        uptime: process.uptime()
    });
});

// Get service info
app.get('/', (req, res) => {
    res.json({
        service: 'POLI Data Service',
        description: 'Multi-market pharmaceutical data from POLI database',
        version: '1.0.0',
        endpoints: {
            '/health': 'Service health status',
            '/api/drugs': 'List all drugs (with pagination)',
            '/api/drugs/search': 'Search drugs by name',
            '/api/drugs/by-market/:market': 'Get drugs by market',
            '/api/drugs/by-atc/:atcCode': 'Get drugs by ATC code',
            '/api/drugs/by-company/:company': 'Get drugs by company',
            '/api/drugs/:id': 'Get specific drug details',
            '/api/analysis/cross-market/:genericName': 'Cross-market analysis for a generic',
            '/api/analysis/price-comparison': 'Price comparison across markets',
            '/api/companies': 'List all companies',
            '/api/companies/:company/portfolio': 'Get company portfolio',
            '/api/stats': 'Database statistics',
            '/api/reprocess': 'Reprocess raw data (POST)'
        },
        metadata: poliData?.metadata || {}
    });
});

// Get database statistics
app.get('/api/stats', (req, res) => {
    if (!poliData) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const stats = {
        ...poliData.metadata,
        marketBreakdown: {},
        drugTypeBreakdown: {},
        reimbursementStats: {},
        priceStats: {}
    };

    // Calculate market breakdown
    poliData.drugs.forEach(drug => {
        stats.marketBreakdown[drug.market] = (stats.marketBreakdown[drug.market] || 0) + 1;

        if (drug.drugType) {
            stats.drugTypeBreakdown[drug.drugType] = (stats.drugTypeBreakdown[drug.drugType] || 0) + 1;
        }

        const reimb = drug.regulatory.reimbursementStatus ? 'reimbursed' : 'not_reimbursed';
        stats.reimbursementStats[drug.market] = stats.reimbursementStats[drug.market] || {};
        stats.reimbursementStats[drug.market][reimb] = (stats.reimbursementStats[drug.market][reimb] || 0) + 1;
    });

    // Calculate price statistics
    const prices = poliData.drugs
        .map(d => d.pricing.priceEUR)
        .filter(p => p !== null && p > 0);

    if (prices.length > 0) {
        stats.priceStats = {
            min: Math.min(...prices).toFixed(2),
            max: Math.max(...prices).toFixed(2),
            average: (prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(2),
            median: prices.sort((a, b) => a - b)[Math.floor(prices.length / 2)].toFixed(2)
        };
    }

    res.json(stats);
});

// List all drugs with pagination
app.get('/api/drugs', (req, res) => {
    if (!poliData) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const offset = (page - 1) * limit;

    const paginatedDrugs = poliData.drugs.slice(offset, offset + limit);

    res.json({
        page,
        limit,
        total: poliData.drugs.length,
        totalPages: Math.ceil(poliData.drugs.length / limit),
        drugs: paginatedDrugs
    });
});

// Search drugs
app.get('/api/drugs/search', (req, res) => {
    if (!poliData) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const query = req.query.q?.toLowerCase();
    if (!query) {
        return res.status(400).json({ error: 'Search query required' });
    }

    const results = poliData.drugs.filter(drug =>
        drug.brandName?.toLowerCase().includes(query) ||
        drug.genericName?.toLowerCase().includes(query) ||
        drug.company?.toLowerCase().includes(query)
    );

    res.json({
        query,
        count: results.length,
        results: results.slice(0, 100) // Limit to 100 results
    });
});

// Get drugs by market
app.get('/api/drugs/by-market/:market', (req, res) => {
    if (!poliData) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const market = req.params.market.toUpperCase();
    const drugs = poliData.drugs.filter(d => d.market === market);

    res.json({
        market,
        count: drugs.length,
        drugs: drugs.slice(0, 100) // Limit for performance
    });
});

// Get drugs by ATC code
app.get('/api/drugs/by-atc/:atcCode', (req, res) => {
    if (!processor) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const atcCode = req.params.atcCode.toUpperCase();
    const drugs = processor.atcIndex.get(atcCode) || [];

    res.json({
        atcCode,
        count: drugs.length,
        drugs
    });
});

// Get drugs by company
app.get('/api/drugs/by-company/:company', (req, res) => {
    if (!processor) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const portfolio = processor.getCompanyPortfolio(req.params.company);

    res.json(portfolio);
});

// Get specific drug details
app.get('/api/drugs/:id', (req, res) => {
    if (!poliData) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const drug = poliData.drugs.find(d => d.id === req.params.id);

    if (!drug) {
        return res.status(404).json({ error: 'Drug not found' });
    }

    res.json(drug);
});

// Cross-market analysis
app.get('/api/analysis/cross-market/:genericName', (req, res) => {
    if (!processor) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const analysis = processor.analyzeCrossMarket(req.params.genericName);

    if (!analysis) {
        return res.status(404).json({ error: 'Generic drug not found' });
    }

    res.json(analysis);
});

// Price comparison endpoint
app.get('/api/analysis/price-comparison', (req, res) => {
    if (!processor) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const { genericName, atcCode } = req.query;

    let drugs;
    if (genericName) {
        drugs = processor.drugIndex.get(genericName.toLowerCase()) || [];
    } else if (atcCode) {
        drugs = processor.atcIndex.get(atcCode.toUpperCase()) || [];
    } else {
        return res.status(400).json({ error: 'Either genericName or atcCode required' });
    }

    if (drugs.length === 0) {
        return res.status(404).json({ error: 'No drugs found for comparison' });
    }

    // Group by market and calculate statistics
    const comparison = {};
    drugs.forEach(drug => {
        if (!comparison[drug.market]) {
            comparison[drug.market] = {
                drugs: [],
                prices: []
            };
        }

        comparison[drug.market].drugs.push({
            brandName: drug.brandName,
            company: drug.company,
            strength: drug.strength,
            priceEUR: drug.pricing.priceEUR,
            pricePerUnit: drug.pricing.pricePerUnit
        });

        if (drug.pricing.priceEUR) {
            comparison[drug.market].prices.push(drug.pricing.priceEUR);
        }
    });

    // Calculate market statistics
    Object.keys(comparison).forEach(market => {
        const prices = comparison[market].prices;
        if (prices.length > 0) {
            comparison[market].stats = {
                min: Math.min(...prices).toFixed(2),
                max: Math.max(...prices).toFixed(2),
                average: (prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(2),
                count: prices.length
            };
        }
    });

    res.json({
        query: { genericName, atcCode },
        markets: Object.keys(comparison),
        comparison
    });
});

// List all companies
app.get('/api/companies', (req, res) => {
    if (!processor) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const companies = Array.from(processor.companyIndex.keys()).map(company => ({
        name: company,
        productCount: processor.companyIndex.get(company).length
    }));

    companies.sort((a, b) => b.productCount - a.productCount);

    res.json({
        total: companies.length,
        companies: companies.slice(0, 100) // Top 100 companies
    });
});

// Get company portfolio
app.get('/api/companies/:company/portfolio', (req, res) => {
    if (!processor) {
        return res.status(503).json({ error: 'Data not loaded yet' });
    }

    const portfolio = processor.getCompanyPortfolio(req.params.company);

    if (portfolio.totalProducts === 0) {
        return res.status(404).json({ error: 'Company not found' });
    }

    res.json(portfolio);
});

// Reprocess data endpoint
app.post('/api/reprocess', async (req, res) => {
    try {
        console.log('🔄 Reprocessing POLI data...');

        processor = new PoliDataProcessor();
        await processor.processAllMarkets();
        await processor.saveProcessedData();

        const processedDataPath = path.join(__dirname, 'processed-poli-data.json');
        const data = JSON.parse(fs.readFileSync(processedDataPath, 'utf8'));
        poliData = data;

        res.json({
            success: true,
            message: 'Data reprocessed successfully',
            stats: poliData.metadata
        });
    } catch (error) {
        console.error('Error reprocessing data:', error);
        res.status(500).json({
            error: 'Failed to reprocess data',
            details: error.message
        });
    }
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(500).json({
        error: 'Internal server error',
        message: err.message
    });
});

// Start server
async function startServer() {
    try {
        await initializeData();

        app.listen(PORT, () => {
            console.log(`
╔════════════════════════════════════════════╗
║       POLI Data Service Started            ║
╠════════════════════════════════════════════╣
║  Port: ${PORT}                                ║
║  URL: http://localhost:${PORT}                ║
║  Docs: http://localhost:${PORT}/               ║
╠════════════════════════════════════════════╣
║  Total Drugs: ${String(poliData?.drugs?.length || 0).padEnd(29)}║
║  Markets: ${String(poliData?.metadata?.markets?.length || 0).padEnd(33)}║
╚════════════════════════════════════════════╝
            `);
        });
    } catch (error) {
        console.error('❌ Failed to start server:', error);
        process.exit(1);
    }
}

startServer();

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully...');
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('SIGINT received, shutting down gracefully...');
    process.exit(0);
});