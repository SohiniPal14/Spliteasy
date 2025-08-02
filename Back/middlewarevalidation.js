const { body, param, query } = require('express-validator');

const validationRules = {
  // User validation
  registerUser: [
    body('name')
      .trim()
      .isLength({ min: 2, max: 50 })
      .withMessage('Name must be between 2 and 50 characters'),
    body('email')
      .isEmail()
      .normalizeEmail()
      .withMessage('Please enter a valid email'),
    body('password')
      .isLength({ min: 6 })
      .withMessage('Password must be at least 6 characters long')
      .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
      .withMessage('Password must contain at least one lowercase letter, one uppercase letter, and one number')
  ],

  loginUser: [
    body('email')
      .isEmail()
      .normalizeEmail()
      .withMessage('Please enter a valid email'),
    body('password')
      .exists()
      .withMessage('Password is required')
  ],

  updateProfile: [
    body('name')
      .optional()
      .trim()
      .isLength({ min: 2, max: 50 })
      .withMessage('Name must be between 2 and 50 characters'),
    body('email')
      .optional()
      .isEmail()
      .normalizeEmail()
      .withMessage('Please enter a valid email'),
    body('phone')
      .optional()
      .matches(/^[\+]?[1-9][\d]{0,15}$/)
      .withMessage('Phone number must be valid'),
    body('currency')
      .optional()
      .isIn(['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY'])
      .withMessage('Invalid currency')
  ],

  // Group validation
  createGroup: [
    body('name')
      .trim()
      .isLength({ min: 1, max: 100 })
      .withMessage('Group name is required and must be less than 100 characters'),
    body('description')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Description must be less than 500 characters'),
    body('memberEmails')
      .optional()
      .isArray()
      .withMessage('Member emails must be an array'),
    body('memberEmails.*')
      .optional()
      .isEmail()
      .withMessage('Each member email must be valid'),
    body('currency')
      .optional()
      .isIn(['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY'])
      .withMessage('Invalid currency'),
    body('groupType')
      .optional()
      .isIn(['trip', 'home', 'couple', 'other'])
      .withMessage('Invalid group type')
  ],

  updateGroup: [
    body('name')
      .optional()
      .trim()
      .isLength({ min: 1, max: 100 })
      .withMessage('Group name must be between 1 and 100 characters'),
    body('description')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Description must be less than 500 characters')
  ],

  addMember: [
    body('email')
      .isEmail()
      .normalizeEmail()
      .withMessage('Valid email is required')
  ],

  // Expense validation
  createExpense: [
    body('description')
      .trim()
      .isLength({ min: 1, max: 200 })
      .withMessage('Description is required and must be less than 200 characters'),
    body('amount')
      .isFloat({ min: 0.01, max: 999999.99 })
      .withMessage('Amount must be between 0.01 and 999,999.99'),
    body('groupId')
      .isInt({ min: 1 })
      .withMessage('Valid group ID is required'),
    body('splitBetween')
      .isArray({ min: 1 })
      .withMessage('At least one person must be selected to split with'),
    body('splitBetween.*')
      .isInt({ min: 1 })
      .withMessage('Each split member must have a valid user ID'),
    body('category')
      .optional()
      .isIn(['food', 'transport', 'accommodation', 'entertainment', 'utilities', 'shopping', 'healthcare', 'education', 'other'])
      .withMessage('Invalid category'),
    body('date')
      .optional()
      .isISO8601()
      .withMessage('Date must be in valid ISO format'),
    body('notes')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Notes cannot exceed 500 characters')
  ],

  updateExpense: [
    body('description')
      .optional()
      .trim()
      .isLength({ min: 1, max: 200 })
      .withMessage('Description must be between 1 and 200 characters'),
    body('amount')
      .optional()
      .isFloat({ min: 0.01, max: 999999.99 })
      .withMessage('Amount must be between 0.01 and 999,999.99'),
    body('splitBetween')
      .optional()
      .isArray({ min: 1 })
      .withMessage('At least one person must be selected to split with'),
    body('category')
      .optional()
      .isIn(['food', 'transport', 'accommodation', 'entertainment', 'utilities', 'shopping', 'healthcare', 'education', 'other'])
      .withMessage('Invalid category'),
    body('notes')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Notes cannot exceed 500 characters')
  ],

  // Payment validation
  createPayment: [
    body('toUserId')
      .isInt({ min: 1 })
      .withMessage('Valid recipient ID is required'),
    body('amount')
      .isFloat({ min: 0.01, max: 999999.99 })
      .withMessage('Amount must be between 0.01 and 999,999.99'),
    body('groupId')
      .isInt({ min: 1 })
      .withMessage('Valid group ID is required'),
    body('method')
      .optional()
      .isIn(['cash', 'venmo', 'paypal', 'bank_transfer', 'credit_card', 'debit_card', 'check', 'other'])
      .withMessage('Invalid payment method'),
    body('description')
      .optional()
      .isLength({ max: 200 })
      .withMessage('Description cannot exceed 200 characters'),
    body('notes')
      .optional()
      .isLength({ max: 500 })
      .withMessage('Notes cannot exceed 500 characters')
  ],

  // Parameter validation
  validateId: [
    param('id')
      .isInt({ min: 1 })
      .withMessage('ID must be a positive integer')
  ],

  validateGroupId: [
    param('groupId')
      .isInt({ min: 1 })
      .withMessage('Group ID must be a positive integer')
  ],

  // Query validation
  validatePagination: [
    query('page')
      .optional()
      .isInt({ min: 1 })
      .withMessage('Page must be a positive integer'),
    query('limit')
      .optional()
      .isInt({ min: 1, max: 100 })
      .withMessage('Limit must be between 1 and 100')
  ]
};

module.exports = validationRules;