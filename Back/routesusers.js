const express = require('express');
const { validationResult } = require('express-validator');
const { User, Group, Expense, Payment } = require('./database');
const auth = require('./middlewareauth');
const validationRules = require('./middlewarevalidation');
const { errorResponse, successResponse, getDateRange } = require('./utilshelpers');
const { Op } = require('sequelize');

const router = express.Router();

// @route   GET /api/users/profile
// @desc    Get user profile with statistics
// @access  Private
router.get('/profile', auth, async (req, res) => {
    try {
        const user = await User.findByPk(req.user.id, {
            include: [{
                association: 'groups',
                attributes: ['id', 'name', 'description', 'totalExpenses', 'currency', 'createdAt'],
                through: { attributes: ['balance', 'role', 'joinedAt'] }
            }]
        });

        if (!user) {
            return errorResponse(res, 404, 'User not found');
        }

        // Get user statistics
        const stats = await getUserStatistics(user.id);

        successResponse(res, { 
            user: {
                ...user.toJSON(),
                statistics: stats
            }
        });

    } catch (error) {
        console.error('Get profile error:', error);
        errorResponse(res, 500, 'Server error while fetching profile');
    }
});

// @route   PUT /api/users/profile
// @desc    Update user profile
// @access  Private
router.put('/profile', auth, validationRules.updateProfile, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { name, email, phone, currency, timezone, avatar } = req.body;

        // Check if email is already taken by another user
        if (email && email !== req.user.email) {
            const existingUser = await User.findOne({ 
                where: { 
                    email: email.toLowerCase(),
                    id: { [Op.ne]: req.user.id }
                }
            });
            
            if (existingUser) {
                return errorResponse(res, 400, 'Email is already taken');
            }
        }

        // Update user
        await req.user.update({
            ...(name && { name }),
            ...(email && { email: email.toLowerCase() }),
            ...(phone !== undefined && { phone }),
            ...(currency && { currency }),
            ...(timezone && { timezone }),
            ...(avatar !== undefined && { avatar })
        });

        successResponse(res, {
            user: {
                id: req.user.id,
                name: req.user.name,
                email: req.user.email,
                phone: req.user.phone,
                currency: req.user.currency,
                timezone: req.user.timezone,
                avatar: req.user.avatar,
                totalBalance: req.user.totalBalance
            }
        }, 'Profile updated successfully');

    } catch (error) {
        console.error('Update profile error:', error);
        errorResponse(res, 500, 'Server error while updating profile');
    }
});

// @route   GET /api/users/search
// @desc    Search users by email or name
// @access  Private
router.get('/search', auth, async (req, res) => {
    try {
        const { q, limit = 10 } = req.query;
        
        if (!q || q.length < 2) {
            return errorResponse(res, 400, 'Search query must be at least 2 characters');
        }

        const users = await User.findAll({
            where: {
                [Op.and]: [
                    {
                        [Op.or]: [
                            { email: { [Op.like]: `%${q}%` } },
                            { name: { [Op.like]: `%${q}%` } }
                        ]
                    },
                    { id: { [Op.ne]: req.user.id } },
                    { isActive: true }
                ]
            },
            attributes: ['id', 'name', 'email', 'avatar'],
            limit: parseInt(limit)
        });

        successResponse(res, { users });

    } catch (error) {
        console.error('Search users error:', error);
        errorResponse(res, 500, 'Server error while searching users');
    }
});

// @route   GET /api/users/activity
// @desc    Get user activity feed
// @access  Private
router.get('/activity', auth, validationRules.validatePagination, async (req, res) => {
    try {
        const { page = 1, limit = 20, period = 'month' } = req.query;
        const { startDate, endDate } = getDateRange(period);
        const offset = (page - 1) * limit;

        // Get recent expenses
        const expenses = await Expense.findAll({
            where: {
                [Op.or]: [
                    { paidBy: req.user.id },
                    { '$splitMembers.id$': req.user.id }
                ],
                createdAt: {
                    [Op.between]: [startDate, endDate]
                }
            },
            include: [
                {
                    association: 'payer',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name']
                },
                {
                    association: 'splitMembers',
                    attributes: ['id', 'name'],
                    through: { attributes: ['amount'] }
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        // Get recent payments
        const payments = await Payment.findAll({
            where: {
                [Op.or]: [
                    { fromUserId: req.user.id },
                    { toUserId: req.user.id }
                ],
                createdAt: {
                    [Op.between]: [startDate, endDate]
                }
            },
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name']
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        // Combine and sort activities
        const activities = [
            ...expenses.map(expense => ({
                type: 'expense',
                id: expense.id,
                description: expense.description,
                amount: expense.amount,
                date: expense.createdAt,
                group: expense.group,
                payer: expense.payer,
                splitMembers: expense.splitMembers,
                category: expense.category
            })),
            ...payments.map(payment => ({
                type: 'payment',
                id: payment.id,
                description: payment.description,
                amount: payment.amount,
                date: payment.createdAt,
                group: payment.group,
                fromUser: payment.fromUser,
                toUser: payment.toUser,
                method: payment.method,
                status: payment.status
            }))
        ].sort((a, b) => new Date(b.date) - new Date(a.date));

        successResponse(res, { 
            activities: activities.slice(0, limit),
            totalPages: Math.ceil(activities.length / limit),
            currentPage: parseInt(page)
        });

    } catch (error) {
        console.error('Get activity error:', error);
        errorResponse(res, 500, 'Server error while fetching activity');
    }
});

// @route   GET /api/users/statistics
// @desc    Get user statistics
// @access  Private
router.get('/statistics', auth, async (req, res) => {
    try {
        const { period = 'month' } = req.query;
        const { startDate, endDate } = getDateRange(period);

        const stats = await getUserStatistics(req.user.id, startDate, endDate);

        successResponse(res, { statistics: stats });

    } catch (error) {
        console.error('Get statistics error:', error);
        errorResponse(res, 500, 'Server error while fetching statistics');
    }
});

// @route   DELETE /api/users/account
// @desc    Deactivate user account
// @access  Private
router.delete('/account', auth, async (req, res) => {
    try {
        // Check if user has any pending balances
        const user = await User.findByPk(req.user.id, {
            include: [{
                association: 'groups',
                through: { 
                    attributes: ['balance'],
                    where: { balance: { [Op.ne]: 0 } }
                }
            }]
        });

        if (user.groups && user.groups.length > 0) {
            return errorResponse(res, 400, 'Cannot deactivate account with pending balances. Please settle all debts first.');
        }

        // Deactivate account
        await req.user.update({ isActive: false });

        successResponse(res, {}, 'Account deactivated successfully');

    } catch (error) {
        console.error('Deactivate account error:', error);
        errorResponse(res, 500, 'Server error while deactivating account');
    }
});

// Helper function to get user statistics
async function getUserStatistics(userId, startDate = null, endDate = null) {
    const dateFilter = startDate && endDate ? {
        createdAt: { [Op.between]: [startDate, endDate] }
    } : {};

    // Total expenses paid
    const totalPaid = await Expense.sum('amount', {
        where: { 
            paidBy: userId,
            ...dateFilter
        }
    }) || 0;

    // Total amount owed (splits)
    const totalOwed = await Expense.sum('amount', {
        include: [{
            association: 'splitMembers',
            where: { id: userId },
            through: { attributes: [] }
        }],
        where: dateFilter
    }) || 0;

    // Number of groups
    const groupCount = await Group.count({
        include: [{
            association: 'members',
            where: { id: userId }
        }]
    });

    // Number of expenses
    const expenseCount = await Expense.count({
        where: {
            [Op.or]: [
                { paidBy: userId },
                { '$splitMembers.id$': userId }
            ],
            ...dateFilter
        },
        include: [{
            association: 'splitMembers',
            attributes: [],
            required: false
        }]
    });

    // Payments sent and received
    const paymentsSent = await Payment.sum('amount', {
        where: { 
            fromUserId: userId,
            status: 'completed',
            ...dateFilter
        }
    }) || 0;

    const paymentsReceived = await Payment.sum('amount', {
        where: { 
            toUserId: userId,
            status: 'completed',
            ...dateFilter
        }
    }) || 0;

    // Category breakdown
    const categoryBreakdown = await Expense.findAll({
        attributes: [
            'category',
            [require('sequelize').fn('SUM', require('sequelize').col('amount')), 'total']
        ],
        where: { 
            paidBy: userId,
            ...dateFilter
        },
        group: ['category'],
        raw: true
    });

    return {
        totalPaid: parseFloat(totalPaid.toFixed(2)),
        totalOwed: parseFloat(totalOwed.toFixed(2)),
        netBalance: parseFloat((totalPaid - totalOwed).toFixed(2)),
        groupCount,
        expenseCount,
        paymentsSent: parseFloat(paymentsSent.toFixed(2)),
        paymentsReceived: parseFloat(paymentsReceived.toFixed(2)),
        categoryBreakdown: categoryBreakdown.map(item => ({
            category: item.category,
            total: parseFloat(item.total)
        }))
    };
}

module.exports = router;