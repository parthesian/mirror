/**
 * CustomCalendar - A floating glass-themed calendar component
 */
class CustomCalendar {
    constructor(inputElement) {
        this.inputElement = inputElement;
        this.calendarElement = null;
        this.currentDate = new Date();
        this.selectedDate = null;
        this.isOpen = false;
        
        this.monthNames = [
            'January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'
        ];
        
        this.dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        
        this.init();
    }
    
    init() {
        this.createCalendar();
        this.bindEvents();

        if (this.inputElement.value) {
            const initialDate = this.parseLocalCalendarDate(this.inputElement.value);
            if (initialDate) {
                this.selectedDate = initialDate;
                this.currentDate = new Date(initialDate.getFullYear(), initialDate.getMonth(), 1);
                this.renderCalendar();
            }
        }
    }

    parseLocalCalendarDate(value) {
        const parsed = window.PhotoDates?.parseCalendarDate(value);
        if (parsed) {
            return new Date(parsed.year, parsed.month - 1, parsed.day);
        }
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || '').trim());
        if (!match) {
            return null;
        }
        return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }
    
    createCalendar() {
        // Create calendar popup
        this.calendarElement = document.createElement('div');
        this.calendarElement.className = 'custom-calendar pop-card';
        this.calendarElement.innerHTML = `
            <div class="calendar-header">
                <button type="button" class="calendar-nav-btn pop-icon-btn prev-month" aria-label="Previous month">
                    <svg class="pop-icon" aria-hidden="true"><use href="/icons/lucide.svg#chevron-left"/></svg>
                </button>
                <div class="calendar-month-year"></div>
                <button type="button" class="calendar-nav-btn pop-icon-btn next-month" aria-label="Next month">
                    <svg class="pop-icon" aria-hidden="true"><use href="/icons/lucide.svg#chevron-right"/></svg>
                </button>
            </div>
            <div class="calendar-weekdays"></div>
            <div class="calendar-days"></div>
        `;
        
        // Insert calendar after the input
        this.inputElement.parentNode.insertBefore(this.calendarElement, this.inputElement.nextSibling);
        
        this.renderCalendar();
    }
    
    bindEvents() {
        // Input click to toggle calendar
        this.inputElement.addEventListener('click', (e) => {
            e.preventDefault();
            this.toggle();
        });
        
        // Input focus to show calendar
        this.inputElement.addEventListener('focus', (e) => {
            e.preventDefault();
            this.show();
        });
        
        // Input change to update calendar
        this.inputElement.addEventListener('change', () => {
            this.updateFromInput();
        });
        
        // Input blur to update calendar
        this.inputElement.addEventListener('blur', (e) => {
            setTimeout(() => {
                this.updateFromInput();
            }, 100);
        });
        
        this.calendarElement.querySelector('.prev-month').addEventListener('click', () => {
            this.currentDate = new Date(this.currentDate.getFullYear(), this.currentDate.getMonth() - 1, 1);
            this.renderCalendar();
        });

        this.calendarElement.querySelector('.next-month').addEventListener('click', () => {
            this.currentDate = new Date(this.currentDate.getFullYear(), this.currentDate.getMonth() + 1, 1);
            this.renderCalendar();
        });
        
        // Day selection
        this.calendarElement.addEventListener('click', (e) => {
            if (e.target.classList.contains('calendar-day') && !e.target.classList.contains('disabled')) {
                const day = parseInt(e.target.textContent);
                this.selectDate(day);
            }
        });
        
        // Close calendar when clicking outside
        document.addEventListener('click', (e) => {
            if (!this.inputElement.contains(e.target) && !this.calendarElement.contains(e.target)) {
                this.hide();
            }
        });
        
        // Keyboard navigation
        this.inputElement.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.toggle();
            } else if (e.key === 'Escape') {
                this.hide();
            }
        });
    }
    
    renderCalendar() {
        const monthYearElement = this.calendarElement.querySelector('.calendar-month-year');
        const weekdaysElement = this.calendarElement.querySelector('.calendar-weekdays');
        const daysElement = this.calendarElement.querySelector('.calendar-days');
        
        // Render month/year header
        monthYearElement.textContent = `${this.monthNames[this.currentDate.getMonth()]} ${this.currentDate.getFullYear()}`;
        
        // Render weekday headers
        weekdaysElement.innerHTML = this.dayNames.map(day => 
            `<div class="calendar-weekday">${day}</div>`
        ).join('');
        
        // Render days
        const firstDay = new Date(this.currentDate.getFullYear(), this.currentDate.getMonth(), 1);
        const lastDay = new Date(this.currentDate.getFullYear(), this.currentDate.getMonth() + 1, 0);
        const startDate = new Date(firstDay);
        startDate.setDate(startDate.getDate() - firstDay.getDay());
        
        const days = [];
        const currentMonth = this.currentDate.getMonth();
        
        for (let i = 0; i < 42; i++) { // 6 weeks * 7 days
            const date = new Date(startDate);
            date.setDate(startDate.getDate() + i);
            
            const isCurrentMonth = date.getMonth() === currentMonth;
            const isSelected = this.selectedDate && 
                date.getDate() === this.selectedDate.getDate() &&
                date.getMonth() === this.selectedDate.getMonth() &&
                date.getFullYear() === this.selectedDate.getFullYear();
            const isToday = this.isToday(date);
            
            days.push(`
                <div class="calendar-day ${!isCurrentMonth ? 'disabled' : ''} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}">
                    ${date.getDate()}
                </div>
            `);
        }
        
        daysElement.innerHTML = days.join('');
    }
    
    selectDate(day) {
        const year = this.currentDate.getFullYear();
        const month = this.currentDate.getMonth() + 1;
        this.selectedDate = new Date(year, month - 1, day);

        const formattedDate = window.PhotoDates
            ? window.PhotoDates.formatCalendarDate(year, month, day)
            : `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        this.inputElement.value = formattedDate;

        this.inputElement.dispatchEvent(new Event('input', { bubbles: true }));
        this.inputElement.dispatchEvent(new Event('change', { bubbles: true }));

        this.renderCalendar();
        this.hide();
    }

    updateFromInput() {
        const inputValue = this.inputElement.value;
        if (inputValue) {
            const newDate = this.parseLocalCalendarDate(inputValue);
            if (newDate && !Number.isNaN(newDate.getTime())) {
                this.selectedDate = newDate;
                this.currentDate = new Date(newDate.getFullYear(), newDate.getMonth(), 1);
                this.renderCalendar();
            }
        } else {
            this.selectedDate = null;
            this.renderCalendar();
        }
    }
    
    isToday(date) {
        const today = new Date();
        return date.getDate() === today.getDate() &&
               date.getMonth() === today.getMonth() &&
               date.getFullYear() === today.getFullYear();
    }
    
    show() {
        if (this.isOpen) return;
        
        this.isOpen = true;
        this.calendarElement.classList.add('active');
        
        this.positionCalendar();
        
        this.calendarElement.style.display = 'block';
        this.calendarElement.style.visibility = 'visible';
        this.calendarElement.style.opacity = '1';
    }
    
    hide() {
        if (!this.isOpen) return;
        
        this.isOpen = false;
        this.calendarElement.classList.remove('active');
        
        // Reset inline styles to let CSS handle the transition
        setTimeout(() => {
            if (!this.isOpen) {
                this.calendarElement.style.display = '';
                this.calendarElement.style.visibility = '';
                this.calendarElement.style.opacity = '';
            }
        }, 300); // Match CSS transition duration
    }
    
    toggle() {
        if (this.isOpen) {
            this.hide();
        } else {
            this.show();
        }
    }
    
    positionCalendar() {
        const inputRect = this.inputElement.getBoundingClientRect();
        const calendarRect = this.calendarElement.getBoundingClientRect();
        const viewportHeight = window.innerHeight;
        const viewportWidth = window.innerWidth;
        
        // Set calendar width to match input width
        this.calendarElement.style.width = `${inputRect.width}px`;
        
        // Reset positioning
        this.calendarElement.style.top = '';
        this.calendarElement.style.bottom = '';
        this.calendarElement.style.left = '';
        this.calendarElement.style.right = '';
        
        // Position below input by default
        let top = inputRect.bottom + 8;
        let left = inputRect.left;
        
        // Check if calendar would go off-screen vertically
        if (inputRect.bottom + calendarRect.height + 8 > viewportHeight) {
            // Position above input instead
            top = inputRect.top - calendarRect.height - 8;
        }
        
        // Check if calendar would go off-screen horizontally
        if (left + inputRect.width > viewportWidth) {
            left = viewportWidth - inputRect.width - 16;
        }
        
        if (left < 16) {
            left = 16;
        }
        
        this.calendarElement.style.position = 'fixed';
        this.calendarElement.style.top = `${top}px`;
        this.calendarElement.style.left = `${left}px`;
        this.calendarElement.style.zIndex = '10001';
    }
    
    destroy() {
        if (this.calendarElement) {
            this.calendarElement.remove();
        }
    }
}

// Function to initialize custom calendars for date inputs
function initializeCustomCalendars() {
    const dateInputs = document.querySelectorAll('input[type="date"]:not([data-custom-calendar])');
    dateInputs.forEach(input => {
        // Mark as processed to avoid duplicate initialization
        input.setAttribute('data-custom-calendar', 'true');
        
        // Hide the native date picker
        input.style.position = 'relative';
        input.style.colorScheme = 'dark';
        
        // Initialize custom calendar
        new CustomCalendar(input);
    });
}

// Auto-initialize custom calendars for date inputs on page load
document.addEventListener('DOMContentLoaded', initializeCustomCalendars);

// Also initialize when new elements are added (for dynamic content like modals)
const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
        if (mutation.type === 'childList') {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    // Check if the added node contains date inputs or is a date input itself
                    if (node.matches && node.matches('input[type="date"]')) {
                        initializeCustomCalendars();
                    } else if (node.querySelector) {
                        const dateInputs = node.querySelectorAll('input[type="date"]');
                        if (dateInputs.length > 0) {
                            initializeCustomCalendars();
                        }
                    }
                }
            });
        }
    });
});

// Start observing the document for changes
observer.observe(document.body, {
    childList: true,
    subtree: true
});

// Export for use in other modules
window.CustomCalendar = CustomCalendar;
window.initializeCustomCalendars = initializeCustomCalendars;
