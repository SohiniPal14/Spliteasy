// Navigation functions
function showAuth() {
    hideAllPages();
    document.getElementById('authPage').classList.remove('hidden');
}

function showSignUp() {
    document.getElementById('signInForm').classList.add('hidden');
    document.getElementById('signUpForm').classList.remove('hidden');
}

function showSignIn() {
    document.getElementById('signUpForm').classList.add('hidden');
    document.getElementById('signInForm').classList.remove('hidden');
}

function showDashboard() {
    hideAllPages();
    document.getElementById('dashboardPage').classList.remove('hidden');
}

function showCreateGroup() {
    hideAllPages();
    document.getElementById('createGroupPage').classList.remove('hidden');
}

function showGroupDetails(groupName) {
    hideAllPages();
    document.getElementById('groupTitle').textContent = groupName;
    document.getElementById('groupDetailsPage').classList.remove('hidden');
}

function showAddExpense() {
    hideAllPages();
    document.getElementById('addExpensePage').classList.remove('hidden');
}

function showPayments() {
    hideAllPages();
    document.getElementById('paymentsPage').classList.remove('hidden');
}

function hideAllPages() {
    const pages = [
        'authPage', 
        'dashboardPage', 
        'createGroupPage', 
        'groupDetailsPage', 
        'addExpensePage', 
        'paymentsPage'
    ];
    
    pages.forEach(page => {
        document.getElementById(page).classList.add('hidden');
    });
}

// Functionality functions
function addMember() {
    const container = event.target.parentElement;
    const newInput = document.createElement('input');
    newInput.type = 'email';
    newInput.className = 'form-group input';
    newInput.placeholder = 'Enter email address';
    newInput.style.marginTop = '8px';
    
    // Insert before the "Add another member" button
    container.insertBefore(newInput, event.target);
}

function createGroup() {
    // Get form data
    const groupName = document.querySelector('#createGroupPage input[type="text"]').value;
    
    if (!groupName.trim()) {
        alert('Please enter a group name');
        return;
    }
    
    // Show success message
    alert('Group "' + groupName + '" created successfully! 🎉');
    
    // Navigate back to dashboard
    showDashboard();
    
    // In a real app, you would:
    // - Send data to server
    // - Update the groups list
    // - Clear the form
}

function addExpense() {
    // Get form data
    const description = document.querySelector('#addExpensePage input[type="text"]').value;
    const amount = document.querySelector('#addExpensePage input[type="number"]').value;
    const paidBy = document.querySelector('#addExpensePage select').value;
    
    if (!description.trim() || !amount || parseFloat(amount) <= 0) {
        alert('Please fill in all required fields with valid values');
        return;
    }
    
    // Show success message
    alert('Expense "' + description + '" for $' + amount + ' added successfully! 💰');
    
    // Navigate back to group details
    showGroupDetails('Weekend Trip');
    
    // In a real app, you would:
    // - Send data to server
    // - Update balances
    // - Refresh expense list
    // - Clear the form
}

function recordPayment(person, amount) {
    // Show confirmation dialog
    const confirmed = confirm(
        'Record payment of $' + amount.toFixed(2) + ' from ' + person + '?'
    );
    
    if (confirmed) {
        alert('Payment of $' + amount.toFixed(2) + ' from ' + person + ' recorded! ✅');
        
        // In a real app, you would:
        // - Send payment data to server
        // - Update balances
        // - Refresh payment suggestions
        // - Show updated balances
    }
}

// Utility functions
function formatCurrency(amount) {
    return '$' + parseFloat(amount).toFixed(2);
}

function validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

// Form validation helpers
function validateCreateGroupForm() {
    const groupName = document.querySelector('#createGroupPage input[type="text"]').value;
    const emails = Array.from(document.querySelectorAll('#createGroupPage input[type="email"]'))
        .map(input => input.value.trim())
        .filter(email => email !== '');
    
    if (!groupName.trim()) {
        return { valid: false, message: 'Group name is required' };
    }
    
    for (let email of emails) {
        if (!validateEmail(email)) {
            return { valid: false, message: 'Please enter valid email addresses' };
        }
    }
    
    return { valid: true };
}

function validateExpenseForm() {
    const description = document.querySelector('#addExpensePage input[type="text"]').value;
    const amount = document.querySelector('#addExpensePage input[type="number"]').value;
    const checkedMembers = document.querySelectorAll('#addExpensePage input[type="checkbox"]:checked');
    
    if (!description.trim()) {
        return { valid: false, message: 'Description is required' };
    }
    
    if (!amount || parseFloat(amount) <= 0) {
        return { valid: false, message: 'Please enter a valid amount' };
    }
    
    if (checkedMembers.length === 0) {
        return { valid: false, message: 'Please select at least one person to split with' };
    }
    
    return { valid: true };
}

// Enhanced functionality with validation
function createGroupWithValidation() {
    const validation = validateCreateGroupForm();
    
    if (!validation.valid) {
        alert(validation.message);
        return;
    }
    
    createGroup();
}

function addExpenseWithValidation() {
    const validation = validateExpenseForm();
    
    if (!validation.valid) {
        alert(validation.message);
        return;
    }
    
    addExpense();
}

// Initialize app when DOM is loaded
document.addEventListener('DOMContentLoaded', function() {
    // Show authentication page by default
    showAuth();
    
    // Add event listeners for form submissions
    const forms = document.querySelectorAll('form');
    forms.forEach(form => {
        form.addEventListener('submit', function(e) {
            e.preventDefault(); // Prevent actual form submission
        });
    });
    
    // Add keyboard navigation
    document.addEventListener('keydown', function(e) {
        // ESC key to go back
        if (e.key === 'Escape') {
            const currentPage = document.querySelector('.page:not(.hidden)');
            if (currentPage) {
                const pageId = currentPage.id;
                
                switch (pageId) {
                    case 'createGroupPage':
                    case 'groupDetailsPage':
                        showDashboard();
                        break;
                    case 'addExpensePage':
                    case 'paymentsPage':
                        showGroupDetails('Weekend Trip');
                        break;
                    case 'dashboardPage':
                        showAuth();
                        break;
                }
            }
        }
    });
    
    // Add smooth scrolling for better UX
    document.documentElement.style.scrollBehavior = 'smooth';
});

// Sample data management (in a real app, this would come from a server)
const sampleData = {
    user: {
        name: 'John',
        email: 'john@example.com'
    },
    groups: [
        {
            id: 1,
            name: 'Weekend Trip',
            members: ['John', 'Sarah', 'Mike', 'Lisa'],
            balance: 45.50,
            expenses: [
                { description: 'Hotel Booking', amount: 200.00, paidBy: 'John', date: '2 days ago' },
                { description: 'Dinner', amount: 82.00, paidBy: 'Sarah', date: '3 days ago' },
                { description: 'Gas', amount: 45.00, paidBy: 'Mike', date: '4 days ago' }
            ]
        },
        {
            id: 2,
            name: 'Roommates',
            members: ['John', 'Sarah', 'Mike'],
            balance: -23.75,
            expenses: []
        }
    ]
};
