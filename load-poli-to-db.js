const fs = require('fs');
const csv = require('csv-parser');
const path = require('path');
const { Pool } = require('pg');

// Database connection
const pool = new Pool({
    host: 'localhost',
    port: 5432,
    database: 'medicines',
    user: 'admin',
    password: 'password'
});

class PoliDataLoader {
    constructor() {
        this.markets = ['turk', 'us', 'uk', 'french', 'german'];
        this.totalLoaded = 0;
        this.totalFailed = 0;
        this.totalSkipped = 0;
    }

    // Parse CSV file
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

    // Map market to source
    mapMarketToSource(market) {
        const mapping = {
            'turk': 'TITCK',
            'us': 'FDA',
            'uk': 'MHRA',
            'french': 'ANSM',
            'german': 'BfArM'
        };
        return mapping[market] || market.toUpperCase();
    }

    // Generate unique barcode
    generateBarcode(record, market, index) {
        const source = this.mapMarketToSource(market);
        const id = record['National Drug ID'] || record['International Drug ID'] || index;
        return `${source}_POLI_${id}`.substring(0, 50);
    }

    // Process single market
    async processMarket(market) {
        const filePath = path.join(__dirname, `${market}-market-poli.csv`);

        if (!fs.existsSync(filePath)) {
            console.log(`File not found: ${filePath}`);
            return { loaded: 0, skipped: 0, failed: 0 };
        }

        console.log(`\nProcessing ${market.toUpperCase()} market data...`);
        const records = await this.parseCSV(filePath);

        let loaded = 0, skipped = 0, failed = 0;
        const client = await pool.connect();

        try {
            await client.query('BEGIN');

            for (let i = 0; i < records.length; i++) {
                const record = records[i];

                // Skip empty records
                if (!record['Brand Name'] || record['Brand Name'].includes('Unnamed')) {
                    skipped++;
                    continue;
                }

                try {
                    // Extract and clean data
                    const brandName = record['Brand Name']?.trim() || null;
                    const genericName = record['Generic Name']?.trim() || null;
                    const productName = brandName || genericName;

                    if (!productName) {
                        skipped++;
                        continue;
                    }

                    // Parse numeric values
                    const parseNumber = (val) => {
                        if (!val) return null;
                        const cleaned = String(val).replace(/[^0-9.-]/g, '');
                        const num = parseFloat(cleaned);
                        return isNaN(num) ? null : num;
                    };

                    // Prepare medicine data
                    const medicine = {
                        barcode: this.generateBarcode(record, market, i),
                        productName: productName.substring(0, 255),
                        activeIngredient: genericName?.substring(0, 500) || null,
                        atcCode: record['ATC Code']?.trim()?.substring(0, 10) || null,
                        dosageForm: record['Dosage Form']?.trim()?.substring(0, 100) || null,
                        strength: record['Strength Comment']?.trim()?.substring(0, 100) || null,
                        licenseHolder: record['Company (Parent)']?.trim()?.substring(0, 200) || null,
                        source: this.mapMarketToSource(market),
                        description: `${market.toUpperCase()} market | ${record['Drug Type'] || ''} | ${record['Source'] || 'POLI'}`.substring(0, 1000)
                    };

                    // Insert into database
                    const query = `
                        INSERT INTO medicines (
                            barcode_number, product_name, active_ingredient, atc_code,
                            dosage_form, strength, license_holder, source, description
                        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                        ON CONFLICT (barcode_number) DO NOTHING
                        RETURNING id
                    `;

                    const result = await client.query(query, [
                        medicine.barcode,
                        medicine.productName,
                        medicine.activeIngredient,
                        medicine.atcCode,
                        medicine.dosageForm,
                        medicine.strength,
                        medicine.licenseHolder,
                        medicine.source,
                        medicine.description
                    ]);

                    if (result.rows.length > 0) {
                        loaded++;

                        // Also save pricing data if available
                        const priceEUR = parseNumber(record['Ex-manufacturer Price (EUR)']);
                        const priceLocal = parseNumber(record['Ex-manufacturer Price (LCU)']);

                        if (priceEUR || priceLocal) {
                            await this.savePricingData(client, result.rows[0].id, {
                                priceEUR,
                                priceLocal,
                                currency: record['Currency (Local)'] || 'EUR',
                                priceDate: record['Price Date'] || new Date().toISOString()
                            });
                        }
                    } else {
                        skipped++; // Already exists
                    }

                } catch (err) {
                    console.error(`Error processing record ${i}:`, err.message);
                    failed++;
                }
            }

            await client.query('COMMIT');
            console.log(`✓ ${market.toUpperCase()}: Loaded ${loaded}, Skipped ${skipped}, Failed ${failed}`);

            return { loaded, skipped, failed };

        } catch (error) {
            await client.query('ROLLBACK');
            console.error(`Transaction error for ${market}:`, error.message);
            return { loaded: 0, skipped: 0, failed: records.length };

        } finally {
            client.release();
        }
    }

    // Save pricing data
    async savePricingData(client, medicineId, pricing) {
        try {
            const query = `
                INSERT INTO pricing_data (
                    medicine_id, price, currency, price_type, source_country, valid_from
                ) VALUES ($1, $2, $3, 'EX_MANUFACTURER', $4, $5)
                ON CONFLICT DO NOTHING
            `;

            await client.query(query, [
                medicineId,
                pricing.priceEUR || pricing.priceLocal,
                pricing.currency,
                pricing.currency === 'TRY' ? 'TURKEY' :
                pricing.currency === 'USD' ? 'USA' :
                pricing.currency === 'GBP' ? 'UK' :
                pricing.currency === 'EUR' ? 'EU' : 'OTHER',
                pricing.priceDate
            ]);
        } catch (error) {
            // Pricing table might not exist, ignore error
        }
    }

    // Process all markets
    async processAllMarkets() {
        console.log('=' .repeat(60));
        console.log('POLI DATA LOADER - Loading Multi-Market Drug Data');
        console.log('=' .repeat(60));

        for (const market of this.markets) {
            const result = await this.processMarket(market);
            this.totalLoaded += result.loaded;
            this.totalSkipped += result.skipped;
            this.totalFailed += result.failed;
        }

        // Get final statistics
        const stats = await this.getDatabaseStats();

        console.log('\n' + '=' .repeat(60));
        console.log('LOADING COMPLETE');
        console.log('=' .repeat(60));
        console.log(`Total Loaded: ${this.totalLoaded}`);
        console.log(`Total Skipped: ${this.totalSkipped}`);
        console.log(`Total Failed: ${this.totalFailed}`);
        console.log('\nDatabase Statistics:');

        for (const stat of stats) {
            console.log(`  ${stat.source}: ${stat.count} medicines`);
        }

        console.log('=' .repeat(60));
    }

    // Get database statistics
    async getDatabaseStats() {
        try {
            const result = await pool.query(`
                SELECT source, COUNT(*) as count
                FROM medicines
                GROUP BY source
                ORDER BY count DESC
            `);
            return result.rows;
        } catch (error) {
            console.error('Error getting stats:', error.message);
            return [];
        }
    }
}

// Run loader
if (require.main === module) {
    const loader = new PoliDataLoader();

    loader.processAllMarkets()
        .then(() => {
            console.log('\n✓ POLI data loading completed successfully');
            process.exit(0);
        })
        .catch(error => {
            console.error('\n✗ Fatal error:', error);
            process.exit(1);
        })
        .finally(() => {
            pool.end();
        });
}

module.exports = PoliDataLoader;