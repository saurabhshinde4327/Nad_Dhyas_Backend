const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const bcrypt = require('bcrypt');

// ==========================================
// Root Admin Login
// ==========================================
router.post('/login', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const { username, password } = req.body;
        
        if (!username || !password) {
            return res.status(400).json({
                success: false,
                error: 'Username and password are required'
            });
        }
        
        // Ensure root_admin table exists with role and branch columns
        try {
            await connection.execute(`
                CREATE TABLE IF NOT EXISTS root_admin (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    username VARCHAR(100) NOT NULL UNIQUE,
                    password VARCHAR(255) NOT NULL,
                    role ENUM('ROOT', 'BRANCH') NOT NULL DEFAULT 'BRANCH',
                    branch VARCHAR(100) NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_username (username),
                    INDEX idx_role (role),
                    INDEX idx_branch (branch)
                )
            `);
            
            // Check if columns exist, if not add them (for existing tables)
            try {
                await connection.execute(`SELECT role FROM root_admin LIMIT 1`);
            } catch (err) {
                if (err.code === 'ER_BAD_FIELD_ERROR') {
                    // Add role and branch columns if they don't exist
                    await connection.execute(`
                        ALTER TABLE root_admin 
                        ADD COLUMN role ENUM('ROOT', 'BRANCH') NOT NULL DEFAULT 'BRANCH',
                        ADD COLUMN branch VARCHAR(100) NULL
                    `);
                    await connection.execute(`
                        CREATE INDEX idx_role ON root_admin(role)
                    `);
                    await connection.execute(`
                        CREATE INDEX idx_branch ON root_admin(branch)
                    `);
                }
            }
        } catch (err) {
            console.error('Error setting up root_admin table:', err);
        }
        
        // Authenticate user - try exact match first, then case-insensitive
        let [admins] = await connection.execute(
            'SELECT * FROM root_admin WHERE username = ?',
            [username]
        );
        
        // If not found, try case-insensitive match (for transition period)
        if (admins.length === 0) {
            [admins] = await connection.execute(
                'SELECT * FROM root_admin WHERE LOWER(username) = LOWER(?)',
                [username]
            );
        }
        
        if (admins.length === 0) {
            console.log(`Login failed: Username '${username}' not found`);
            return res.status(401).json({
                success: false,
                error: 'Invalid username or password'
            });
        }
        
        const admin = admins[0];
        
        // Check if password is already hashed (bcrypt hashes start with $2a$, $2b$, or $2y$)
        const isHashed = admin.password && (
            admin.password.startsWith('$2a$') || 
            admin.password.startsWith('$2b$') || 
            admin.password.startsWith('$2y$')
        );
        
        let passwordMatch = false;
        
        if (isHashed) {
            // Password is hashed, compare using bcrypt
            // Try exact password first
            passwordMatch = await bcrypt.compare(password, admin.password);
            
            // If exact match fails, try case variations for transition (Godoli/godoli)
            if (!passwordMatch && (admin.username.toLowerCase() === 'godoli' || admin.username.toLowerCase() === 'krantismruti')) {
                // Try lowercase version
                passwordMatch = await bcrypt.compare(password.toLowerCase(), admin.password);
                // Try capitalized version
                if (!passwordMatch && password.length > 0) {
                    const capitalizedPassword = password.charAt(0).toUpperCase() + password.slice(1).toLowerCase();
                    passwordMatch = await bcrypt.compare(capitalizedPassword, admin.password);
                }
            }
        } else {
            // Password is plain text (legacy), compare directly (case-insensitive for transition)
            const storedPasswordLower = admin.password.toLowerCase();
            const providedPasswordLower = password.toLowerCase();
            
            if (storedPasswordLower === providedPasswordLower) {
                passwordMatch = true;
                // Update password to hashed version with correct capitalization
                try {
                    // Use the provided password (with correct case) for hashing
                    const hashedPassword = await bcrypt.hash(password, 10);
                    await connection.execute(
                        'UPDATE root_admin SET password = ? WHERE id = ?',
                        [hashedPassword, admin.id]
                    );
                    console.log(`Password hashed for user: ${username}`);
                } catch (hashErr) {
                    console.error('Error hashing password:', hashErr);
                }
            }
        }
        
        if (!passwordMatch) {
            console.log(`Login failed: Password mismatch for user '${username}'`);
            return res.status(401).json({
                success: false,
                error: 'Invalid username or password'
            });
        }
        
        // Successful login - return admin info including role and branch
        console.log(`[ADMIN LOGIN] User: ${admin.username}, Role: ${admin.role || 'BRANCH'}, Branch: "${admin.branch || 'N/A'}"`);
        res.json({
            success: true,
            message: 'Login successful',
            admin: {
                id: admin.id,
                username: admin.username,
                role: admin.role || 'BRANCH',
                branch: admin.branch || null
            }
        });
        
    } catch (error) {
        console.error('Admin Login Error:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Login failed'
        });
    } finally {
        connection.release();
    }
});

// ==========================================
// Helper: Get admin from session/request
// ==========================================
async function getAdminFromRequest(req, connection) {
    // Get admin info from request body or headers
    const adminId = req.body?.adminId || req.headers['x-admin-id'];
    const adminUsername = req.body?.adminUsername || req.headers['x-admin-username'];
    
    if (!adminId && !adminUsername) {
        return null;
    }
    
    let query = 'SELECT * FROM root_admin WHERE ';
    const params = [];
    
    if (adminId) {
        query += 'id = ?';
        params.push(adminId);
    } else {
        // Try exact match first, then case-insensitive
        query += 'username = ?';
        params.push(adminUsername);
    }
    
    let [admins] = await connection.execute(query, params);
    
    // If not found and username provided, try case-insensitive
    if (admins.length === 0 && adminUsername) {
        query = 'SELECT * FROM root_admin WHERE LOWER(username) = LOWER(?)';
        [admins] = await connection.execute(query, [adminUsername]);
    }
    
    if (admins.length > 0) {
        const admin = admins[0];
        console.log(`[getAdminFromRequest] Found admin: ${admin.username}, Role: ${admin.role}, Branch: "${admin.branch}"`);
        return admin;
    }
    
    return null;
}

// ==========================================
// Get All Student Records (with role-based access)
// ==========================================
router.post('/students', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const { branch, search, adminId, adminUsername, adminRole, adminBranch } = req.body;
        
        // Get admin info from request body - ALWAYS get from database for accurate branch info
        let admin = null;
        if (adminId || adminUsername) {
            admin = await getAdminFromRequest(req, connection);
            if (admin) {
                console.log(`[STUDENTS API] Admin retrieved from DB: ${admin.username}, Role: ${admin.role}, Branch: "${admin.branch}"`);
            }
        }
        
        // If admin not found in DB but adminRole provided, try to get from DB using adminUsername
        if (!admin && adminRole && adminUsername) {
            // Try case-insensitive lookup
            const [admins] = await connection.execute(
                'SELECT * FROM root_admin WHERE LOWER(username) = LOWER(?)',
                [adminUsername]
            );
            if (admins.length > 0) {
                admin = admins[0];
                console.log(`[STUDENTS API] Admin found via case-insensitive lookup: ${admin.username}, Branch: "${admin.branch}"`);
            }
        }
        
        // Last resort: use provided adminRole and adminBranch (but this is less reliable)
        if (!admin && adminRole) {
            admin = {
                role: adminRole,
                branch: adminBranch || null
            };
            console.log(`[STUDENTS API] Using provided adminRole: ${adminRole}, Branch: "${adminBranch}"`);
        }
        
        if (!admin) {
            console.log(`[STUDENTS API] No admin found - adminId: ${adminId}, adminUsername: ${adminUsername}, adminRole: ${adminRole}`);
            return res.status(401).json({
                success: false,
                error: 'Admin authentication required'
            });
        }
        
        // Ensure admin has branch if it's a BRANCH admin
        if (admin.role === 'BRANCH' && !admin.branch) {
            console.log(`[STUDENTS API] WARNING: BRANCH admin ${admin.username} has no branch assigned!`);
        }
        
        // Build query with optional filters
        // For BRANCH admins, query from branch-specific tables if they exist
        let query = '';
        const params = [];
        
        if (admin && admin.role === 'BRANCH' && admin.branch) {
            // Get branch-specific table name
            const branchTableName = getBranchTableName(admin.branch);
            const branchMusicPrefsTable = getBranchMusicPrefsTable(admin.branch);
            const branchDonationFeeTable = getBranchDonationFeeTable(admin.branch);
            
            console.log(`[BRANCH ADMIN] Admin branch: "${admin.branch}"`);
            console.log(`[BRANCH ADMIN] Branch table: ${branchTableName || 'N/A'}`);
            console.log(`[BRANCH ADMIN] Music prefs table: ${branchMusicPrefsTable || 'music_preferences'}`);
            console.log(`[BRANCH ADMIN] Donation fee table: ${branchDonationFeeTable || 'donation_fee'}`);
            
            if (branchTableName) {
                // Query from branch-specific table (where students are stored when they select this branch)
                // Build query with branch-specific tables
                const musicTable = branchMusicPrefsTable || 'music_preferences';
                const donationTable = branchDonationFeeTable || 'donation_fee';
                
                query = `
                    SELECT 
                        af.admission_id,
                        af.branch,
                        af.admission_date,
                        af.full_name,
                        af.address,
                        af.phone,
                        af.date_of_birth,
                        af.age,
                        af.email_id,
                        af.form_no,
                        mp.instrumental_selection,
                        mp.indian_classical_vocal,
                        mp.dance,
                        mp.education_job_details,
                        mp.joining_date,
                        df.payment_type,
                        df.transaction_id,
                        df.amount_paid,
                        df.donation_id
                    FROM ${branchTableName} af
                    LEFT JOIN ${musicTable} mp ON af.admission_id = mp.admission_id
                    LEFT JOIN ${donationTable} df ON af.admission_id = df.admission_id
                    WHERE 1=1
                `;
                // No need for branch filter - branch table already contains only that branch's students
                console.log(`[BRANCH ADMIN] Querying from branch-specific table: ${branchTableName}`);
                console.log(`[BRANCH ADMIN] Using music table: ${musicTable}, donation table: ${donationTable}`);
            } else {
                // Fallback to main table if branch table doesn't exist
                query = `
                    SELECT 
                        af.admission_id,
                        af.branch,
                        af.admission_date,
                        af.full_name,
                        af.address,
                        af.phone,
                        af.date_of_birth,
                        af.age,
                        af.email_id,
                        af.form_no,
                        mp.instrumental_selection,
                        mp.indian_classical_vocal,
                        mp.dance,
                        mp.education_job_details,
                        mp.joining_date,
                        df.payment_type,
                        df.transaction_id,
                        df.amount_paid,
                        df.donation_id
                    FROM admission_form af
                    LEFT JOIN music_preferences mp ON af.admission_id = mp.admission_id
                    LEFT JOIN donation_fee df ON af.admission_id = df.admission_id
                    WHERE 1=1
                `;
                // Use flexible matching
                const adminBranchLower = admin.branch.toLowerCase().trim();
                const branchName = adminBranchLower.split(',')[0].trim();
                query += ' AND (LOWER(TRIM(af.branch)) = LOWER(TRIM(?)) OR LOWER(TRIM(af.branch)) LIKE ?)';
                params.push(admin.branch);
                params.push(`%${branchName}%`);
            }
        } else {
            // ROOT admin or no branch filter - use main table
            query = `
                SELECT 
                    af.admission_id,
                    af.branch,
                    af.admission_date,
                    af.full_name,
                    af.address,
                    af.phone,
                    af.date_of_birth,
                    af.age,
                    af.email_id,
                    af.form_no,
                    mp.instrumental_selection,
                    mp.indian_classical_vocal,
                    mp.dance,
                    mp.education_job_details,
                    mp.joining_date,
                    df.payment_type,
                    df.transaction_id,
                    df.amount_paid,
                    df.donation_id
                FROM admission_form af
                LEFT JOIN music_preferences mp ON af.admission_id = mp.admission_id
                LEFT JOIN donation_fee df ON af.admission_id = df.admission_id
                WHERE 1=1
            `;
            
            if (branch && branch !== 'all') {
                // ROOT admin can filter by branch if provided
                query += ' AND af.branch = ?';
                params.push(branch);
            }
        }
        
        // Debug: Log the final query for branch admins
        if (admin && admin.role === 'BRANCH') {
            console.log(`[BRANCH ADMIN] Query filter: LOWER(TRIM(af.branch)) = LOWER(TRIM("${admin.branch}"))`);
        }
        
        // Search by name, email, or transaction ID
        if (search) {
            query += ' AND (af.full_name LIKE ? OR af.email_id LIKE ? OR df.transaction_id LIKE ?)';
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern);
        }
        
        query += ' ORDER BY af.admission_date DESC, af.admission_id DESC';
        
        // Debug logging for branch admins
        if (admin && admin.role === 'BRANCH') {
            console.log(`[BRANCH ADMIN] Executing query with ${params.length} parameter(s)`);
            console.log(`[BRANCH ADMIN] Parameters:`, params);
        }
        
        const [records] = await connection.execute(query, params);
        
        // Debug logging
        if (admin && admin.role === 'BRANCH') {
            console.log(`[BRANCH ADMIN] Found ${records.length} student record(s)`);
            if (records.length > 0) {
                console.log(`[BRANCH ADMIN] First student branch: "${records[0].branch}"`);
            } else {
                // Check if there are any students with similar branch names
                const [allBranches] = await connection.execute(
                    'SELECT DISTINCT branch FROM admission_form WHERE LOWER(branch) LIKE "%godoli%"'
                );
                console.log(`[BRANCH ADMIN] Students with "godoli" in branch name:`, allBranches.map(b => b.branch));
            }
        }
        
        res.json({
            success: true,
            data: records,
            count: records.length
        });
        
    } catch (error) {
        console.error('Error fetching student records:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to fetch records'
        });
    } finally {
        connection.release();
    }
});

// ==========================================
// Get Dashboard Statistics (with role-based access)
// ==========================================
router.post('/stats', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const { adminId, adminUsername, adminRole, adminBranch } = req.body;
        
        // Get admin info from request body
        let admin = null;
        if (adminId || adminUsername) {
            admin = await getAdminFromRequest(req, connection);
        }
        
        // If admin info provided via request body
        if (!admin && adminRole) {
            admin = {
                role: adminRole,
                branch: adminBranch || null
            };
        }
        
        if (!admin) {
            return res.status(401).json({
                success: false,
                error: 'Admin authentication required'
            });
        }
        
        // For BRANCH admins, check if branch-specific tables exist
        let admissionTable = 'admission_form';
        let donationTable = 'donation_fee';
        let whereClause = '';
        const params = [];
        let useBranchTable = false;
        
        if (admin && admin.role === 'BRANCH' && admin.branch) {
            // Get branch-specific table name
            const branchTableName = getBranchTableName(admin.branch);
            const branchDonationFeeTable = getBranchDonationFeeTable(admin.branch);
            
            if (branchTableName) {
                // Use branch-specific tables
                admissionTable = branchTableName;
                donationTable = branchDonationFeeTable || 'donation_fee';
                useBranchTable = true;
                // No WHERE clause needed - branch table already contains only that branch's students
                whereClause = '';
                console.log(`[STATS API] Using branch-specific table: ${admissionTable}`);
            } else {
                // Fallback to main table with WHERE clause
                const adminBranchLower = admin.branch.toLowerCase().trim();
                const branchName = adminBranchLower.split(',')[0].trim();
                whereClause = 'WHERE (LOWER(TRIM(af.branch)) = LOWER(TRIM(?)) OR LOWER(TRIM(af.branch)) LIKE ?)';
                params.push(admin.branch);
                params.push(`%${branchName}%`);
            }
        }
        
        // Total students
        let totalStudentsQuery = `SELECT COUNT(*) as count FROM ${admissionTable} af ${whereClause}`;
        const [totalStudents] = await connection.execute(totalStudentsQuery, params);
        
        // Total donations/fees collected
        const [totalFees] = await connection.execute(
            `SELECT COALESCE(SUM(COALESCE(df.amount_paid, 0)), 0) as total 
             FROM ${donationTable} df
             LEFT JOIN ${admissionTable} af ON df.admission_id = af.admission_id
             ${whereClause}`,
            params
        );
        
        // Students by branch (only show relevant branches)
        let branchStatsQuery = `
            SELECT 
                af.branch,
                COUNT(*) as count,
                COALESCE(SUM(COALESCE(df.amount_paid, 0)), 0) as total_fees
            FROM ${admissionTable} af
            LEFT JOIN ${donationTable} df ON af.admission_id = df.admission_id
        `;
        
        // Recent admissions (last 30 days) - calculate before branch stats
        let recentQuery = `SELECT COUNT(*) as count FROM ${admissionTable} af WHERE admission_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`;
        const recentParams = [];
        if (admin && admin.role === 'BRANCH' && admin.branch && !useBranchTable) {
            // Only add WHERE clause if using main table
            const adminBranchLower = admin.branch.toLowerCase().trim();
            const branchName = adminBranchLower.split(',')[0].trim();
            recentQuery += ' AND (LOWER(TRIM(af.branch)) = LOWER(TRIM(?)) OR LOWER(TRIM(af.branch)) LIKE ?)';
            recentParams.push(admin.branch);
            recentParams.push(`%${branchName}%`);
        }
        const [recentAdmissions] = await connection.execute(recentQuery, recentParams);
        
        if (admin && admin.role === 'BRANCH' && admin.branch) {
            // If using branch table, no WHERE clause needed (already filtered)
            if (!useBranchTable) {
                // Only add WHERE clause if using main table
                const adminBranchLower = admin.branch.toLowerCase().trim();
                const branchName = adminBranchLower.split(',')[0].trim();
                branchStatsQuery += ' WHERE (LOWER(TRIM(af.branch)) = LOWER(TRIM(?)) OR LOWER(TRIM(af.branch)) LIKE ?) GROUP BY af.branch';
                const [branchStats] = await connection.execute(branchStatsQuery, [admin.branch, `%${branchName}%`]);
                res.json({
                    success: true,
                    stats: {
                        totalStudents: totalStudents[0]?.count || 0,
                        totalFees: totalFees[0]?.total || 0,
                        recentAdmissions: recentAdmissions[0]?.count || 0,
                        branchStats: branchStats
                    }
                });
                connection.release();
                return;
            } else {
                branchStatsQuery += ' GROUP BY af.branch';
            }
        } else {
            branchStatsQuery += ' GROUP BY af.branch';
        }
        
        const [branchStats] = await connection.execute(branchStatsQuery, params);
        
        res.json({
            success: true,
            stats: {
                totalStudents: totalStudents[0]?.count || 0,
                totalFees: totalFees[0]?.total || 0,
                recentAdmissions: recentAdmissions[0]?.count || 0,
                branchStats: branchStats
            }
        });
        
    } catch (error) {
        console.error('Error fetching statistics:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to fetch statistics'
        });
    } finally {
        connection.release();
    }
});

// ==========================================
// Delete Student (ROOT Admin Only)
// ==========================================
router.delete('/students/:id', async (req, res) => {
    const connection = await pool.getConnection();
    
    try {
        const admissionId = parseInt(req.params.id);
        
        if (isNaN(admissionId)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid admission ID'
            });
        }
        
        // Get admin info to verify ROOT access - MUST verify from database, not request body
        const { adminId, adminUsername } = req.body;
        
        // Always verify admin from database to prevent tampering
        let admin = null;
        if (adminId || adminUsername) {
            admin = await getAdminFromRequest(req, connection);
        }
        
        if (!admin) {
            return res.status(401).json({
                success: false,
                error: 'Admin authentication required'
            });
        }
        
        // Only the specific "root" user can delete students - strict check
        if (admin.role !== 'ROOT' || admin.username !== 'root') {
            return res.status(403).json({
                success: false,
                error: 'Only the root administrator (username: root) can delete students. Other admins do not have delete permissions.'
            });
        }
        
        // Get student info before deletion (for branch-specific table deletion)
        const [students] = await connection.execute(
            'SELECT branch FROM admission_form WHERE admission_id = ?',
            [admissionId]
        );
        
        if (students.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Student not found'
            });
        }
        
        const studentBranch = students[0].branch;
        
        await connection.beginTransaction();
        
        try {
            // Delete from branch-specific tables first (if they exist)
            const branchTableName = getBranchTableName(studentBranch);
            if (branchTableName) {
                // Get branch admission_id first
                const [branchAdmissions] = await connection.execute(
                    `SELECT admission_id FROM ${branchTableName} WHERE branch = ? AND full_name = (SELECT full_name FROM admission_form WHERE admission_id = ?) LIMIT 1`,
                    [studentBranch, admissionId]
                );
                
                if (branchAdmissions.length > 0) {
                    const branchAdmissionId = branchAdmissions[0].admission_id;
                    
                    // Delete from branch-specific tables
                    const branchMusicPrefsTable = getBranchMusicPrefsTable(studentBranch);
                    const branchDonationFeeTable = getBranchDonationFeeTable(studentBranch);
                    const branchSignaturesTable = getBranchSignaturesTable(studentBranch);
                    
                    if (branchMusicPrefsTable) {
                        await connection.execute(
                            `DELETE FROM ${branchMusicPrefsTable} WHERE admission_id = ?`,
                            [branchAdmissionId]
                        );
                    }
                    
                    if (branchDonationFeeTable) {
                        await connection.execute(
                            `DELETE FROM ${branchDonationFeeTable} WHERE admission_id = ?`,
                            [branchAdmissionId]
                        );
                    }
                    
                    if (branchSignaturesTable) {
                        await connection.execute(
                            `DELETE FROM ${branchSignaturesTable} WHERE admission_id = ?`,
                            [branchAdmissionId]
                        );
                    }
                    
                    // Delete from branch admission table
                    await connection.execute(
                        `DELETE FROM ${branchTableName} WHERE admission_id = ?`,
                        [branchAdmissionId]
                    );
                }
            }
            
            // Delete from main tables (CASCADE will handle related records, but we'll delete explicitly for safety)
            await connection.execute(
                'DELETE FROM student_credentials WHERE admission_id = ?',
                [admissionId]
            );
            
            await connection.execute(
                'DELETE FROM admission_signatures WHERE admission_id = ?',
                [admissionId]
            );
            
            await connection.execute(
                'DELETE FROM donation_fee WHERE admission_id = ?',
                [admissionId]
            );
            
            await connection.execute(
                'DELETE FROM music_preferences WHERE admission_id = ?',
                [admissionId]
            );
            
            // Finally delete from admission_form (this should cascade, but explicit is safer)
            await connection.execute(
                'DELETE FROM admission_form WHERE admission_id = ?',
                [admissionId]
            );
            
            await connection.commit();
            
            res.json({
                success: true,
                message: 'Student deleted successfully'
            });
            
        } catch (deleteError) {
            await connection.rollback();
            throw deleteError;
        }
        
    } catch (error) {
        console.error('Error deleting student:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to delete student'
        });
    } finally {
        connection.release();
    }
});

// Helper functions for branch table names (same as in register.js)
function getBranchTableName(branch) {
    if (!branch) return null;
    const branchLower = branch.toLowerCase();
    if (branchLower.includes('karmaveer') || branchLower.includes('karamveer')) {
        return 'karmaveer_nagar_table';
    }
    if (branchLower.includes('godoli')) {
        return 'godoli_satara_table';
    }
    if (branchLower.includes('krantismruti') || branchLower.includes('krantismurti')) {
        return 'krantismruti_satara_table';
    }
    if (branchLower.includes('karad')) {
        return 'karad_table';
    }
    return null;
}

function getBranchMusicPrefsTable(branch) {
    if (!branch) return null;
    const branchLower = branch.toLowerCase();
    if (branchLower.includes('karmaveer') || branchLower.includes('karamveer')) {
        return 'karmaveer_nagar_music_preferences';
    }
    if (branchLower.includes('godoli')) {
        return 'godoli_satara_music_preferences';
    }
    if (branchLower.includes('krantismruti') || branchLower.includes('krantismurti')) {
        return 'krantismruti_satara_music_preferences';
    }
    if (branchLower.includes('karad')) {
        return 'karad_music_preferences';
    }
    return null;
}

function getBranchDonationFeeTable(branch) {
    const branchLower = branch.toLowerCase();
    if (branchLower.includes('karmaveer') || branchLower.includes('karamveer')) {
        return 'karmaveer_nagar_donation_fee';
    }
    if (branchLower.includes('godoli')) {
        return 'godoli_satara_donation_fee';
    }
    if (branchLower.includes('krantismruti') || branchLower.includes('krantismurti')) {
        return 'krantismruti_satara_donation_fee';
    }
    if (branchLower.includes('karad')) {
        return 'karad_donation_fee';
    }
    return null;
}

function getBranchSignaturesTable(branch) {
    const branchLower = branch.toLowerCase();
    if (branchLower.includes('karmaveer') || branchLower.includes('karamveer')) {
        return 'karmaveer_nagar_signatures';
    }
    if (branchLower.includes('godoli')) {
        return 'godoli_satara_signatures';
    }
    if (branchLower.includes('krantismruti') || branchLower.includes('krantismurti')) {
        return 'krantismruti_satara_signatures';
    }
    if (branchLower.includes('karad')) {
        return 'karad_signatures';
    }
    return null;
}

module.exports = router;

