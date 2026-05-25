package com.example.users

class UserViewModel {
    fun loadUsers() {
        refresh()
    }

    private fun refresh() {
        UserRepository.fetchUsers()
    }
}
