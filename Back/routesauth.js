const express = require('express');
const { validationResult } = require('express-validator');
const { User } = require('./database');
const auth = require('./middlewareauth');
const validationRules = require('./middlewarevalidation');
const { generateToken, errorResponse, successResponse } = require('./utilshelpers');

const router = express.Router();

// @route   POST /api/auth/register
// @desc    Register a new user
// @access  Public
router.post('/register', validationRules.registerUser, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { name, email, password, phone, currency, timezone } = req.body;

        // Check if user already exists
        const existingUser = await User.findOne({ where: { email: email.toLowerCase() } });
        if (existingUser) {
            return errorResponse(res, 400, 'User already exists with this email');
        }

        // Create new user
        const user = await User.create({ 
            name, 
            email: email.toLowerCase(), 
            password,
            phone,
            currency: currency || 'USD',
            timezone: timezone || 'UTC'
        });

        // Generate token
        const token = generateToken(user.id);

        // Update last login
        await user.updateLastLogin();

        successResponse(res, {
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                currency: user.currency,
                isVerified: user.isVerified
            }
        }, 'User registered successfully');

    } catch (error) {
        console.error('Registration error:', error);
        errorResponse(res, 500, 'Server error during registration');
    }
});

// @route   POST /api/auth/login
// @desc    Login user
// @access  Public
router.post('/login', validationRules.loginUser, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { email, password } = req.body;

        // Find user
        const user = await User.findOne({ where: { email: email.toLowerCase() } });
        if (!user) {
            return errorResponse(res, 400, 'Invalid credentials');
        }

        // Check if account is active
        if (!user.isActive) {
            return errorResponse(res, 400, 'Account is deactivated');
        }

        // Check password
        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            return errorResponse(res, 400, 'Invalid credentials');
        }

        // Generate token
        const token = generateToken(user.id);

        // Update last login
        await user.updateLastLogin();

        successResponse(res, {
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                currency: user.currency,
                totalBalance: user.totalBalance,
                isVerified: user.isVerified,
                lastLoginAt: user.lastLoginAt
            }
        }, 'Login successful');

    } catch (error) {
        console.error('Login error:', error);
        errorResponse(res, 500, 'Server error during login');
    }
});

// @route   GET /api/auth/me
// @desc    Get current user
// @access  Private
router.get('/me', auth, async (req, res) => {
    try {
        const user = await User.findByPk(req.user.id, {
            include: [{
                association: 'groups',
                attributes: ['id', 'name', 'description', 'currency', 'totalExpenses'],
                through: { attributes: ['balance', 'role', 'joinedAt'] }
            }]
        });

        if (!user) {
            return errorResponse(res, 404, 'User not found');
        }

        successResponse(res, { user });

    } catch (error) {
        console.error('Get user error:', error);
        errorResponse(res, 500, 'Server error');
    }
});

// @route   POST /api/auth/refresh
// @desc    Refresh JWT token
// @access  Private
router.post('/refresh', auth, async (req, res) => {
    try {
        const token = generateToken(req.user.id);
        
        successResponse(res, { token }, 'Token refreshed successfully');

    } catch (error) {
        console.error('Token refresh error:', error);
        errorResponse(res, 500, 'Server error during token refresh');
    }
});

// @route   POST /api/auth/logout
// @desc    Logout user (client-side token removal)
// @access  Private
router.post('/logout', auth, async (req, res) => {
    try {
        // In a real app, you might want to blacklist the token
        // For now, we'll just send a success response
        successResponse(res, {}, 'Logged out successfully');

    } catch (error) {
        console.error('Logout error:', error);
        errorResponse(res, 500, 'Server error during logout');
    }
});

// @route   POST /api/auth/change-password
// @desc    Change user password
// @access  Private
router.post('/change-password', auth, [
    validationRules.loginUser[1], // password validation
    require('express-validator').body('newPassword')
        .isLength({ min: 6 })
        .withMessage('New password must be at least 6 characters long')
        .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
        .withMessage('New password must contain at least one lowercase letter, one uppercase letter, and one number')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { password, newPassword } = req.body;

        // Verify current password
        const isMatch = await req.user.comparePassword(password);
        if (!isMatch) {
            return errorResponse(res, 400, 'Current password is incorrect');
        }

        // Update password
        req.user.password = newPassword;
        await req.user.save();

        successResponse(res, {}, 'Password changed successfully');

    } catch (error) {
        console.error('Change password error:', error);
        errorResponse(res, 500, 'Server error during password change');
    }
});

module.exports = router;