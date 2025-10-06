const fs = require('fs');
const csv = require('csv-parser');
const path = require('path');

// POLI Data Processing and Standardization
class PoliDataProcessor {
    constructor() {
        this.markets = ['turk', 'us', 'uk', 'french', 'german'];
        this.processedData = [];
        this.drugIndex = new Map();
        this.companyIndex = new Map();
        this.atcIndex = new Map();
    }

    // Parse CSV files
    async parseCSV(filePath) {
        return new Promise((resolve, reject) => {
            const results = [];
            fs.createReadStream(filePath)
                .pipe(csv())
                .on('data', (data) => results.push(data))
                .on('end', () => resolve(results))
                .on('error', reject);
        });
    }

    // Standardize drug record
    standardizeDrug(record, market) {
        // Clean and extract key fields
        const cleanValue = (val) => {
            if (!val || val === '' || val === 'Unnamed' || val.includes('Unnamed:')) return null;
            return String(val).trim();
        };

        const parseNumber = (val) => {
            if (!val) return null;
            const cleaned = String(val).replace(/[^0-9.-]/g, '');
            const num = parseFloat(cleaned);
            return isNaN(num) ? null : num;
        };

        const parseDate = (val) => {
            if (!val) return null;
            try {
                const date = new Date(val);
                return isNaN(date.getTime()) ? null : date.toISOString();
            } catch {
                return null;
            }
        };

        return {
            // Core identifiers
            id: `${market}_${cleanValue(record['National Drug ID'])}`,
            market: market.toUpperCase(),
            nationalDrugId: cleanValue(record['National Drug ID']),
            internationalDrugId: cleanValue(record['International Drug ID']),

            // Drug information
            brandName: cleanValue(record['Brand Name']),
            genericName: cleanValue(record['Generic Name']),
            atcCode: cleanValue(record['ATC Code']),

            // Company
            company: cleanValue(record['Company (Parent)']),

            // Formulation
            dosageForm: cleanValue(record['Dosage Form']),
            strength: cleanValue(record['Strength Comment']),
            numberOfUnits: parseNumber(record['Number of Units']),
            volume: parseNumber(record['Volume']),
            volumeUnits: cleanValue(record['Volume Units']),

            // Drug type and status
            drugType: cleanValue(record['Drug Type']),
            parallelImport: cleanValue(record['Parallel Import']) === 'Yes',
            orphanDrugDesignation: cleanValue(record['Orphan Drug Designation']) === 'Yes',

            // Pricing (standardized to EUR)
            pricing: {
                currency: cleanValue(record['Currency (Local)']),
                exManufacturerPrice: parseNumber(record['Ex-manufacturer Price (LCU)']),
                wholesalePrice: parseNumber(record['Wholesale Price (LCU)']),
                retailPrice: parseNumber(record['Retail Price (LCU)']),
                priceEUR: parseNumber(record['Ex-manufacturer Price (EUR)']),
                pricePerUnit: parseNumber(record['Price Per Unit (LCU)']),
                dddCost: parseNumber(record['DDD Cost (LCU)']),
                priceDate: parseDate(record['Price Date']),
                exchangeRate: parseNumber(record['Exchange Rate'])
            },

            // Regulatory and reimbursement
            regulatory: {
                firstApprovalDate: parseDate(record['First Approval Date']),
                firstPriceDate: parseDate(record['First Price Date']),
                firstReimbursementDate: parseDate(record['First Reimbursement Date']),
                reimbursementStatus: cleanValue(record['Reimbursement Status']) === 'Yes',
                levelOfReimbursement: cleanValue(record['Level of Reimbursement']),
                hospitalStatus: cleanValue(record['Hospital Status']) === 'Yes' || cleanValue(record['Hospital Status']) === 'NA'
            },

            // Metadata
            source: cleanValue(record['Source']),
            lastUpdated: new Date().toISOString()
        };
    }

    // Create indices for fast lookup
    buildIndices(drugs) {
        drugs.forEach(drug => {
            // Index by generic name
            if (drug.genericName) {
                const key = drug.genericName.toLowerCase();
                if (!this.drugIndex.has(key)) {
                    this.drugIndex.set(key, []);
                }
                this.drugIndex.get(key).push(drug);
            }

            // Index by company
            if (drug.company) {
                const key = drug.company.toLowerCase();
                if (!this.companyIndex.has(key)) {
                    this.companyIndex.set(key, []);
                }
                this.companyIndex.get(key).push(drug);
            }

            // Index by ATC code
            if (drug.atcCode) {
                if (!this.atcIndex.has(drug.atcCode)) {
                    this.atcIndex.set(drug.atcCode, []);
                }
                this.atcIndex.get(drug.atcCode).push(drug);
            }
        });
    }

    // Process all market data
    async processAllMarkets() {
        for (const market of this.markets) {
            const filePath = path.join(__dirname, `${market}-market-poli.csv`);

            try {
                console.log(`Processing ${market} market data...`);
                const rawData = await this.parseCSV(filePath);

                const standardizedData = rawData
                    .filter(record => record['Brand Name'] && record['Brand Name'] !== '﻿Unnamed: 0')
                    .map(record => this.standardizeDrug(record, market));

                this.processedData.push(...standardizedData);
                console.log(`✓ Processed ${standardizedData.length} drugs from ${market} market`);
            } catch (error) {
                console.error(`Error processing ${market} market:`, error.message);
            }
        }

        // Build indices
        this.buildIndices(this.processedData);

        return {
            totalDrugs: this.processedData.length,
            markets: this.markets.length,
            uniqueGenericNames: this.drugIndex.size,
            uniqueCompanies: this.companyIndex.size,
            uniqueATCCodes: this.atcIndex.size
        };
    }

    // Cross-market analysis
    analyzeCrossMarket(genericName) {
        const drugs = this.drugIndex.get(genericName.toLowerCase()) || [];

        if (drugs.length === 0) {
            return null;
        }

        const marketData = {};
        drugs.forEach(drug => {
            if (!marketData[drug.market]) {
                marketData[drug.market] = [];
            }
            marketData[drug.market].push({
                brandName: drug.brandName,
                company: drug.company,
                strength: drug.strength,
                priceEUR: drug.pricing.priceEUR,
                reimbursed: drug.regulatory.reimbursementStatus
            });
        });

        // Calculate price variations
        const prices = drugs
            .map(d => d.pricing.priceEUR)
            .filter(p => p !== null);

        return {
            genericName,
            marketPresence: Object.keys(marketData),
            marketData,
            priceAnalysis: prices.length > 0 ? {
                min: Math.min(...prices),
                max: Math.max(...prices),
                average: prices.reduce((a, b) => a + b, 0) / prices.length,
                variation: Math.max(...prices) - Math.min(...prices)
            } : null
        };
    }

    // Get company portfolio
    getCompanyPortfolio(companyName) {
        const drugs = this.companyIndex.get(companyName.toLowerCase()) || [];

        const portfolio = {
            company: companyName,
            totalProducts: drugs.length,
            markets: [...new Set(drugs.map(d => d.market))],
            therapeuticAreas: [...new Set(drugs.map(d => d.atcCode?.substring(0, 3)).filter(Boolean))],
            products: drugs.map(d => ({
                market: d.market,
                brandName: d.brandName,
                genericName: d.genericName,
                atcCode: d.atcCode,
                priceEUR: d.pricing.priceEUR
            }))
        };

        return portfolio;
    }

    // Save processed data
    async saveProcessedData() {
        const outputPath = path.join(__dirname, 'processed-poli-data.json');

        const output = {
            metadata: {
                processedAt: new Date().toISOString(),
                totalDrugs: this.processedData.length,
                markets: this.markets,
                uniqueGenericNames: this.drugIndex.size,
                uniqueCompanies: this.companyIndex.size,
                uniqueATCCodes: this.atcIndex.size
            },
            drugs: this.processedData,
            indices: {
                byGenericName: Array.from(this.drugIndex.keys()),
                byCompany: Array.from(this.companyIndex.keys()),
                byATCCode: Array.from(this.atcIndex.keys())
            }
        };

        fs.writeFileSync(outputPath, JSON.stringify(output, null, 2));
        console.log(`✓ Saved processed data to ${outputPath}`);

        return outputPath;
    }
}

// Export for use in backend service
module.exports = PoliDataProcessor;

// Run if executed directly
if (require.main === module) {
    (async () => {
        console.log('Starting POLI data processing...\n');

        const processor = new PoliDataProcessor();
        const stats = await processor.processAllMarkets();

        console.log('\n📊 Processing Summary:');
        console.log(`- Total drugs processed: ${stats.totalDrugs}`);
        console.log(`- Markets covered: ${stats.markets}`);
        console.log(`- Unique generic names: ${stats.uniqueGenericNames}`);
        console.log(`- Unique companies: ${stats.uniqueCompanies}`);
        console.log(`- Unique ATC codes: ${stats.uniqueATCCodes}`);

        // Save processed data
        await processor.saveProcessedData();

        // Example analysis
        console.log('\n🔍 Sample Analysis - ESCITALOPRAM:');
        const analysis = processor.analyzeCrossMarket('ESCITALOPRAM');
        if (analysis) {
            console.log(`- Available in markets: ${analysis.marketPresence.join(', ')}`);
            if (analysis.priceAnalysis) {
                console.log(`- Price range: €${analysis.priceAnalysis.min.toFixed(2)} - €${analysis.priceAnalysis.max.toFixed(2)}`);
                console.log(`- Average price: €${analysis.priceAnalysis.average.toFixed(2)}`);
            }
        }

        console.log('\n✅ POLI data processing complete!');
    })();
}