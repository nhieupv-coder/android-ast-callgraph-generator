package com.example.users

import android.os.Bundle
import android.view.View
import androidx.fragment.app.Fragment
import androidx.fragment.app.viewModels

class UserFragment : Fragment(R.layout.fragment_user) {
    private val viewModel: UserViewModel by viewModels()
    private val adapter = UserAdapter()

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        setupRecyclerView()
        observeViewModel()
        viewModel.loadUsers()
    }

    private fun setupRecyclerView() {
        binding.users.adapter = adapter
        adapter.setOnClickListener { user ->
            openUserDetail(user.id)
        }
    }

    private fun observeViewModel() {
        viewModel.users.observe(viewLifecycleOwner) { users ->
            adapter.submitList(users)
        }
    }

    private fun openUserDetail(userId: String) {
        findNavController().navigate(UserFragmentDirections.toDetail(userId))
    }
}
