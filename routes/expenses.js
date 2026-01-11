const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Configure multer for file uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = path.join(__dirname, '../uploads/expenses');
        // Create directory if it doesn't exist
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'expense-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024 // 5MB limit
    },
    fileFilter: function (req, file, cb) {
        const allowedTypes = /jpeg|jpg|png|gif|pdf/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);

        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Only image files (jpeg, jpg, png, gif) and PDF files are allowed!'));
        }
    }
});

// Ensure expenses table exists
async function ensureTableExists() {
    const connection = await pool.getConnection();
    try {
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS expense_bills (
                id INT AUTO_INCREMENT PRIMARY KEY,
                description VARCHAR(500) NOT NULL,
                amount DECIMAL(10, 2) NOT NULL,
                date DATE NOT NULL,
                category VARCHAR(100) DEFAULT 'Other',
                vendor VARCHAR(200) NOT NULL,
                status ENUM('pending', 'paid') DEFAULT 'pending',
                notes TEXT NULL,
                image_url VARCHAR(500) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_date (date),
                INDEX idx_status (status),
                INDEX idx_category (category)
            )
        `);
    } catch (error) {
        console.error('Error creating expense_bills table:', error);
    } finally {
        connection.release();
    }
}

// Initialize table on module load
ensureTableExists();

// GET /api/expenses - Get all expenses
router.get('/', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const [expenses] = await connection.execute(`
            SELECT id, description, amount, date, category, vendor, status, notes, image_url, created_at, updated_at
            FROM expense_bills
            ORDER BY date DESC, created_at DESC
        `);

        res.json({
            success: true,
            expenses: expenses
        });
    } catch (error) {
        console.error('Error fetching expenses:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch expenses'
        });
    } finally {
        connection.release();
    }
});

// POST /api/expenses - Create new expense
router.post('/', upload.single('image'), async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const { description, amount, date, category, vendor, status, notes } = req.body;

        if (!description || !amount || !date || !vendor) {
            return res.status(400).json({
                success: false,
                error: 'Description, amount, date, and vendor are required'
            });
        }

        let imageUrl = null;
        if (req.file) {
            // Store relative path or full URL depending on your setup
            // For production, you'd want to use a CDN or cloud storage
            imageUrl = `/uploads/expenses/${req.file.filename}`;
            // If using a base URL, you might want:
            // imageUrl = `${req.protocol}://${req.get('host')}/uploads/expenses/${req.file.filename}`;
        }

        const [result] = await connection.execute(`
            INSERT INTO expense_bills (description, amount, date, category, vendor, status, notes, image_url)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [description, parseFloat(amount), date, category || 'Other', vendor, status || 'pending', notes || null, imageUrl]);

        res.status(201).json({
            success: true,
            id: result.insertId,
            message: 'Expense bill created successfully'
        });
    } catch (error) {
        console.error('Error creating expense:', error);
        
        // Delete uploaded file if database insert failed
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        
        res.status(500).json({
            success: false,
            error: 'Failed to create expense bill'
        });
    } finally {
        connection.release();
    }
});

// PUT /api/expenses/:id - Update expense
router.put('/:id', upload.single('image'), async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const expenseId = req.params.id;
        const { description, amount, date, category, vendor, status, notes } = req.body;

        if (!description || !amount || !date || !vendor) {
            return res.status(400).json({
                success: false,
                error: 'Description, amount, date, and vendor are required'
            });
        }

        // Get existing expense to delete old image if new one is uploaded
        const [existing] = await connection.execute(
            'SELECT image_url FROM expense_bills WHERE id = ?',
            [expenseId]
        );

        if (existing.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Expense bill not found'
            });
        }

        let imageUrl = existing[0].image_url;
        
        if (req.file) {
            // Delete old image if it exists
            if (imageUrl) {
                const oldImagePath = path.join(__dirname, '..', imageUrl);
                if (fs.existsSync(oldImagePath)) {
                    fs.unlinkSync(oldImagePath);
                }
            }
            
            imageUrl = `/uploads/expenses/${req.file.filename}`;
        }

        await connection.execute(`
            UPDATE expense_bills
            SET description = ?, amount = ?, date = ?, category = ?, vendor = ?, status = ?, notes = ?, image_url = ?
            WHERE id = ?
        `, [description, parseFloat(amount), date, category || 'Other', vendor, status || 'pending', notes || null, imageUrl, expenseId]);

        res.json({
            success: true,
            message: 'Expense bill updated successfully'
        });
    } catch (error) {
        console.error('Error updating expense:', error);
        
        // Delete uploaded file if database update failed
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        
        res.status(500).json({
            success: false,
            error: 'Failed to update expense bill'
        });
    } finally {
        connection.release();
    }
});

// DELETE /api/expenses/:id - Delete expense
router.delete('/:id', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const expenseId = req.params.id;

        // Get expense to delete associated image
        const [expenses] = await connection.execute(
            'SELECT image_url FROM expense_bills WHERE id = ?',
            [expenseId]
        );

        if (expenses.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Expense bill not found'
            });
        }

        // Delete associated image file
        if (expenses[0].image_url) {
            const imagePath = path.join(__dirname, '..', expenses[0].image_url);
            if (fs.existsSync(imagePath)) {
                fs.unlinkSync(imagePath);
            }
        }

        await connection.execute('DELETE FROM expense_bills WHERE id = ?', [expenseId]);

        res.json({
            success: true,
            message: 'Expense bill deleted successfully'
        });
    } catch (error) {
        console.error('Error deleting expense:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to delete expense bill'
        });
    } finally {
        connection.release();
    }
});

module.exports = router;
