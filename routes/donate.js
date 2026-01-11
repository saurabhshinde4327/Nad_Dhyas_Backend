const express = require('express');
const router = express.Router();
const pool = require('../config/database');

// POST /api/donate - Register a new donation
router.post('/', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const data = req.body;
        
        // Validate required fields
        if (!data.name || !data.amount || !data.transactionId || !data.panCard || !data.adhaarCard) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields (Name, Amount, Transaction ID, PAN, Adhaar)'
            });
        }
        
        // Generate invoice number
        const invoiceNumber = `DON-${Date.now()}`;
        
        // Since donations are separate from admissions, we'll create a separate donations table
        // For now, we'll insert into a donations table (you may need to create this table)
        // If the table doesn't exist, we'll handle it gracefully
        
        // Check if donations table exists, if not create it
        try {
            await connection.execute(`
                CREATE TABLE IF NOT EXISTS donations (
                    donation_id INT AUTO_INCREMENT PRIMARY KEY,
                    full_name VARCHAR(150) NOT NULL,
                    email VARCHAR(150),
                    phone VARCHAR(15),
                    address TEXT,
                    pan_card VARCHAR(20) NOT NULL,
                    adhaar_card VARCHAR(20) NOT NULL,
                    amount DECIMAL(10, 2) NOT NULL,
                    transaction_id VARCHAR(100) NOT NULL,
                    invoice_number VARCHAR(100) NOT NULL UNIQUE,
                    branch VARCHAR(100) DEFAULT 'General',
                    payment_mode VARCHAR(50) DEFAULT 'One Time',
                    donated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            
            // Insert donation record
            const [result] = await connection.execute(
                `INSERT INTO donations 
                (full_name, email, phone, address, pan_card, adhaar_card, amount, transaction_id, invoice_number, branch, payment_mode)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    data.name,
                    data.email || null,
                    data.phone || null,
                    data.address || null,
                    data.panCard,
                    data.adhaarCard,
                    parseFloat(data.amount),
                    data.transactionId,
                    invoiceNumber,
                    data.branch || 'General',
                    data.paymentMode || 'One Time'
                ]
            );
            
            res.status(201).json({
                success: true,
                id: result.insertId,
                invoiceNumber: invoiceNumber
            });
            
        } catch (tableError) {
            // If table creation fails, it might already exist, try insert
            if (tableError.code === 'ER_TABLE_EXISTS_ERROR') {
                const [result] = await connection.execute(
                    `INSERT INTO donations 
                    (full_name, email, phone, address, pan_card, adhaar_card, amount, transaction_id, invoice_number, branch, payment_mode)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        data.name,
                        data.email || null,
                        data.phone || null,
                        data.address || null,
                        data.panCard,
                        data.adhaarCard,
                        parseFloat(data.amount),
                        data.transactionId,
                        invoiceNumber,
                        data.branch || 'General',
                        data.paymentMode || 'One Time'
                    ]
                );
                
                res.status(201).json({
                    success: true,
                    id: result.insertId,
                    invoiceNumber: invoiceNumber
                });
            } else {
                throw tableError;
            }
        }
        
    } catch (error) {
        console.error('Donation Error:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Donation failed'
        });
    } finally {
        connection.release();
    }
});

module.exports = router;

